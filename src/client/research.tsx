import React, { useState, useEffect, useRef } from 'react'
import { periods, type Dict, msg } from '../shared/model'
import { api, useData, fmt, KV, Options, Wait, time, tone, signed, type Context } from './shared'
import { Plot } from './quotes'
import { names, builtins, example, defaultsSMC, higherFor, factors } from '../research/rules'
import { ArrowDown, ArrowUp, Layers, Play, Database } from 'lucide-react'
const tabs: Dict = {
  smc: '结构分析',
  score: '评分排行',
  library: '策略库',
  backtest: '历史回测',
  live: '实盘复盘',
  history: '历史数据',
}
const taskNames: Dict = { smc: '结构', score: '评分', backtest: '回测', sync: '同步', capture: '成交快照' }
let taskNavigationId = 0
const states: Dict = {
  queued: '排队中',
  running: '运行中',
  paused: '已暂停',
  failed: '失败',
  cancelled: '已取消',
  done: '完成',
}
const day = 86400000
const date = (ts: number) => new Date(ts + 8 * 3600000).toISOString().slice(0, 10)
const start = (d: string) => Date.parse(d + 'T00:00:00+08:00')
const stamp = (ts: number) => (ts ? date(ts) + ' ' + time(ts) : '—')
const json = (v: any) => JSON.stringify(v, null, 2)
const bytes = (x: number) =>
  x > 1024 ** 3
    ? fmt(x / 1024 ** 3, 2) + ' GiB'
    : x > 1024 ** 2
      ? fmt(x / 1024 ** 2, 1) + ' MiB'
      : fmt(x / 1024, 1) + ' KiB'
const intervals = Object.fromEntries(Object.keys(periods).map((i) => [i, i]))
function Select({ label, v, set, list }: { label: string; v: string; set: (k: string) => void; list: Dict }) {
  return (
    <label>
      {label}
      <select value={v} onChange={(e) => set(e.target.value)}>
        {Object.entries(list).map(([k, x]) => (
          <option key={k} value={k}>
            {x}
          </option>
        ))}
      </select>
    </label>
  )
}
function Raw({ label, value }: { label: string; value: unknown }) {
  return (
    <details>
      <summary>{label}</summary>
      <pre>{json(value)}</pre>
    </details>
  )
}
function jobRunning(j?: Dict) {
  return j && ['queued', 'running'].includes(j.state)
}
function JobBar({ j, action }: { j: Dict; action: (a: string) => void }) {
  const p = j.progress
  return (
    <div className="rs-job">
      <div className="between">
        <strong>
          {taskNames[j.op]} · {states[j.state]}
        </strong>
        <div className="row tags">
          {jobRunning(j) && j.op === 'sync' && <button onClick={() => action('pause')}>暂停</button>}
          {['paused', 'failed'].includes(j.state) && <button onClick={() => action('resume')}>继续</button>}
          {(jobRunning(j) || j.state === 'paused') && <button onClick={() => action('cancel')}>取消</button>}
        </div>
      </div>
      {jobRunning(j) && (
        <>
          <progress value={p?.total ? p.done : undefined} max={p?.total || 1} />
          <small>
            {p?.label} {p?.total ? p.done + ' / ' + p.total : ''}
          </small>
        </>
      )}
      {j.error && <div className="warn">{j.error}</div>}
    </div>
  )
}
function useTask(initial?: string) {
  const [job, J] = useState<Dict | undefined>(initial ? { id: initial, state: 'running' } : undefined),
    [error, E] = useState(''),
    [starting, S] = useState(false)
  const current = useRef(initial)
  const active = !!jobRunning(job)
  useEffect(() => {
    if (!active || !job?.id) return
    const id = job.id
    let done = false,
      timer: number
    const poll = async () => {
      try {
        const x = await api('research_job', { id })
        if (done || current.current !== id) return
        J(x)
        if (jobRunning(x)) timer = window.setTimeout(poll, 850)
      } catch (e) {
        if (!done) {
          E(msg(e))
          J(undefined)
        }
      }
    }
    void poll()
    return () => {
      done = true
      clearTimeout(timer)
    }
  }, [job?.id, active])
  const run = async (op: string, v: Dict) => {
    E('')
    S(true)
    try {
      const result = await api(op, v)
      current.current = result.id
      J(result)
    } catch (e) {
      E(msg(e))
    } finally {
      S(false)
    }
  }
  const action = (a: string) => void run('research_job', { id: job?.id, action: a })
  return {
    job,
    run,
    active: active || starting,
    open: (id: string, offset = 0) => run('research_job', { id, offset }),
    ui: (
      <>
        {job && job.state !== 'done' && <JobBar j={job} action={action} />}
        {error && <div className="warn">{error}</div>}
      </>
    ),
    result: job?.result,
  }
}
function Pager({ r, go }: { r: Dict; go: (offset: number) => void }) {
  if (!r.offset && !r.nextOffset) return null
  return (
    <div className="between">
      <button disabled={!r.offset} onClick={() => go(Math.max(0, r.offset - (r.trades ? 40 : 50)))}>
        上一页
      </button>
      <small>
        {r.offset + 1} / {r.count}
      </small>
      <button disabled={!r.nextOffset} onClick={() => go(r.nextOffset)}>
        下一页
      </button>
    </div>
  )
}
function Smc(ctx: Context) {
  const t = useTask(ctx.nav.jobId),
    [i, I] = useState(ctx.nav.interval || '15m'),
    [cfg, C] = useState(json(defaultsSMC)),
    [err, E] = useState('')
  const r = t.result
  return (
    <>
      <Select label="分析周期" v={i} set={I} list={intervals} />
      <details>
        <summary>结构参数 · 左右确认、缺口与订单块</summary>
        <textarea value={cfg} rows={10} onChange={(e) => C(e.target.value)} />
        <small>breakBy 选 close 或 wick。gapBps 为万分比，expiry 为区域有效根数。</small>
      </details>
      <button
        className="accent"
        disabled={t.active}
        onClick={() => {
          try {
            E('')
            void t.run('market_smc', { symbol: ctx.s, market: ctx.m, interval: i, smc: JSON.parse(cfg) })
          } catch (e) {
            E(msg(e))
          }
        }}
      >
        <Layers size={15} />
        分析结构
      </button>
      {err && <small>{err}</small>}
      {t.ui}
      {r?.bars && (
        <>
          <div className="between">
            <b>
              {r.symbol} · {r.interval} · {r.direction > 0 ? '多头' : r.direction < 0 ? '空头' : '方向未定'}
            </b>
            <small>{stamp(r.asOf)}</small>
          </div>
          {r.warnings?.map((w: string, idx: number) => (
            <small className="warn" key={idx}>
              {w}
            </small>
          ))}
          <Plot
            bars={r.bars}
            smc={r}
            sub="volume"
            over={[]}
            levels={false}
            orders={[]}
            trades={[]}
            positions={[]}
          />
          <small>结构按确认时点标记。订单块为规则推断。图轴 UTC，明细为北京时间。</small>
          <b>结构事件</b>
          {r.events
            .filter((x: Dict) => !['ob', 'fvg'].includes(x.kind))
            .slice(-20)
            .reverse()
            .map((x: Dict, j: number) => (
              <div className="between" key={j}>
                <span className={tone(x.direction)}>
                  {(
                    {
                      touchFvg: '回踩 FVG',
                      touchOb: '回踩 OB',
                      sweep: '流动性扫取',
                      choch: 'CHoCH',
                      break: '初破',
                    } as Dict
                  )[x.kind] || x.kind.toUpperCase()}
                  　{fmt(x.price)}
                </span>
                <small>{time(x.confirmed, true)} 确认</small>
              </div>
            ))}
          <b>价格区域</b>
          {r.zones
            .slice(-20)
            .reverse()
            .map((z: Dict, j: number) => (
              <div className="between" key={j}>
                <span className={tone(z.direction)}>
                  {z.kind.toUpperCase()}　{fmt(z.low)} – {fmt(z.high)}
                </span>
                <small>
                  {
                    (
                      {
                        fresh: '未触及',
                        partial: '部分回补',
                        filled: '完全回补',
                        invalid: '已失效',
                        expired: '已到期',
                      } as Dict
                    )[z.status]
                  }{' '}
                  · {time(z.confirmed, true)}
                </small>
              </div>
            ))}
        </>
      )}
    </>
  )
}
function Breakdown({ row }: { row: Dict }) {
  const [side, S] = useState('long')
  const score = row.detail?.[side]
  return (
    <div className="rs-box">
      <div className="between">
        <b>{row.symbol}</b>
        <Options value={side} items={{ long: '多头', short: '空头' }} onChange={S} />
      </div>
      {row.error && <small>{row.error}</small>}
      {score && (
        <>
          <div className="rs-number">
            {fmt(score.score, 1)} <small>/ 100　覆盖 {fmt(score.coverage, 1)}%</small>
          </div>
          {score.vetoed && <div className="warn">触发否决条件</div>}
          <div className="rs-factor">
            <small>因子</small>
            <small>原始值</small>
            <small>贡献 / 权重</small>
          </div>
          {score.parts.map((p: Dict, i: number) => (
            <div key={i} className="rs-factor">
              <span>{p.label}</span>
              <small>{fmt(p.value, 4)}</small>
              <b>
                {fmt(p.points, 2)} / {fmt(p.weight, 2)}
              </b>
            </div>
          ))}
          {row.models && (
            <details>
              <summary>内置模型对比</summary>
              {Object.entries(row.models).map(([k, m]: [string, any]) => (
                <div className="between" key={k}>
                  {names[k]}
                  <span>
                    多 {fmt(m.long.score, 1)}　空 {fmt(m.short.score, 1)}
                  </span>
                </div>
              ))}
            </details>
          )}
          <Raw label="原始行情与因子" value={{ bar: row.bar, ...row.values }} />
          {row.warnings?.map((x: string, i: number) => (
            <small key={i}>{x}</small>
          ))}
        </>
      )}
    </div>
  )
}
function Scores(ctx: Context & { lib: Dict }) {
  const t = useTask(ctx.nav.jobId),
    [scope, Q] = useState(ctx.nav.scope || 'single'),
    [i, I] = useState(ctx.nav.interval || '15m'),
    [higher, H] = useState(ctx.nav.higher || higherFor(i)),
    [model, M] = useState(ctx.nav.model || 'composite'),
    [direction, D] = useState(ctx.nav.direction || 'long'),
    [quote, U] = useState(ctx.nav.quote || 'USDT'),
    [row, R] = useState<Dict>()
  const params = { market: ctx.m, symbol: ctx.s, scope, interval: i, higher, model, direction, quote }
  const saved = useData(
    'market_score',
    { ...params, action: 'last' },
    0,
    ctx.rev + (t.job?.state === 'cancelled' ? t.job.updated : 0),
  )
  const [query, A] = useState(ctx.nav.jobId ? json(params) : '')
  const report = (query === json(params) && t.result) || saved.data
  const r = Array.isArray(report?.rows) ? report : undefined
  const id = t.result === r ? t.job?.id : r?.id
  const versions = ctx.lib.versions.filter((v: Dict) => v.kind === 'model')
  return (
    <>
      <Options value={scope} items={{ single: '单币', watch: '自选', market: '全市场' }} onChange={Q} />
      <Select
        label="评分模型"
        v={model}
        set={(k) => {
          M(k)
          const c = versions.find((v: Dict) => v.id === k)?.config
          if (c?.interval) I(c.interval)
          if (c) H(c.higher || higherFor(c.interval || i))
        }}
        list={{
          ...names,
          ...Object.fromEntries(versions.map((v: Dict) => [v.id, v.name + ' · ' + time(v.ts, true)])),
        }}
      />
      <div className="rs-grid">
        <Select
          label="主周期"
          v={i}
          set={(k) => {
            I(k)
            H(higherFor(k))
          }}
          list={intervals}
        />
        <Select label="趋势周期" v={higher} set={H} list={intervals} />
      </div>
      {scope !== 'single' && (
        <Options value={direction} onChange={D} items={{ long: '按多头排序', short: '按空头排序' }} />
      )}
      {scope === 'market' && (
        <Options value={quote} onChange={U} items={{ USDT: 'USDT 计价', USDC: 'USDC 计价', all: '全部计价' }} />
      )}
      <button
        className="accent"
        disabled={t.active}
        onClick={() => {
          R(undefined)
          A(json(params))
          void t.run('market_score', params)
        }}
      >
        <Play size={14} />
        重新计算
      </button>
      {t.ui}
      <small>手动刷新 · 多空分数表示条件满足度，不能当作胜率。</small>
      {!r && (
        <div className="quiet">
          {report ? '该任务没有评分数据。' : saved.error || '当前组合还没有评分记录'}
          {report && ['smc', 'backtest'].includes(t.job?.op) && (
            <button onClick={() => ctx.go('策略研究', { ...t.job?.nav, tab: t.job?.op, jobId: t.job?.id })}>
              打开{taskNames[t.job!.op]}报告
            </button>
          )}
        </div>
      )}
      {r && (
        <>
          <small>
            {r.market === 'spot' ? '现货' : '永续'} · {r.interval} / {r.higher} ·{' '}
            {r.scope === 'watch' ? '自选' : r.scope === 'market' ? '全市场' : '单币'}
          </small>
          <div className="between">
            <strong>
              {r.covered} / {r.total} 完整
            </strong>
            <small>{stamp(r.asOf)} 截止</small>
          </div>
          {r.scope === 'single' ? (
            r.rows.map((x: Dict) => <Breakdown key={x.symbol} row={x} />)
          ) : (
            <>
              {r.rows.map((x: Dict, j: number) => (
                <button
                  className="rs-rank"
                  key={x.symbol}
                  onClick={() =>
                    void ctx.run(async () => {
                      const y = await api('research_job', { id, symbolDetail: x.symbol })
                      R({ ...y.result.selectedRow, report: id })
                    })
                  }
                >
                  <small>{j + 1 + (r.offset || 0)}</small>
                  <b>{x.symbol}</b>
                  {x.error ? (
                    <small>{x.error}</small>
                  ) : (
                    <>
                      <span className="pos">
                        <ArrowUp size={12} />
                        {x.long}
                      </span>
                      <span className="neg">
                        <ArrowDown size={12} />
                        {x.short}
                      </span>
                    </>
                  )}
                </button>
              ))}
              <Pager
                r={r}
                go={(n) => {
                  A(json(params))
                  void t.open(id, n)
                }}
              />
              {row && row.report === id && <Breakdown row={row} />}
            </>
          )}
        </>
      )}
    </>
  )
}
function Library({ lib, run }: Context & { lib: Dict }) {
  const [kind, K] = useState('strategy'),
    [name, N] = useState('我的策略'),
    [raw, C] = useState(json(example)),
    [choice, V] = useState(''),
    [note, T] = useState('')
  const versions = lib.versions.filter((v: Dict) => v.kind === kind)
  const pick = (k: string) => {
    V(k)
    T('')
    const v = versions.find((x: Dict) => x.id === k)
    C(json(v?.config ?? (kind === 'strategy' ? example : builtins[k || 'composite'])))
    N(v?.name ?? (kind === 'strategy' ? '我的策略' : names[k || 'composite'] + ' · 副本'))
  }
  let config: Dict | undefined
  try {
    config = JSON.parse(raw)
  } catch {}
  return (
    <>
      <Options
        value={kind}
        items={{ strategy: '交易策略', model: '评分模型' }}
        onChange={(x) => {
          K(x)
          V('')
          C(json(x === 'strategy' ? example : builtins.composite))
          N(x === 'strategy' ? '我的策略' : '我的评分')
          T('')
        }}
      />
      <Select
        label="载入配置"
        list={{
          '': kind === 'strategy' ? '内置示例 · 突破回踩' : '内置综合评分',
          ...(kind === 'model' ? names : {}),
          ...Object.fromEntries(versions.map((v: Dict) => [v.id, v.name + ' · ' + stamp(v.ts)])),
        }}
        v={choice}
        set={pick}
      />
      <label>
        保存名称
        <input value={name} onChange={(e) => N(e.target.value)} />
      </label>
      {kind === 'model' && config?.weights && (
        <div className="rs-grid">
          {Object.entries({ ...factors, smc: 'SMC', trend: '趋势', volume: '量价', capital: '资金' }).map(
            ([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  min={0}
                  value={config?.weights?.[key] ?? 0}
                  onChange={(e) =>
                    C(json({ ...config, weights: { ...config?.weights, [key]: +e.target.value } }))
                  }
                />
              </label>
            ),
          )}
        </div>
      )}
      {kind === 'strategy' && config && (
        <div className="rs-grid">
          <Select
            label="信号周期"
            list={intervals}
            v={config.interval}
            set={(interval) => C(json({ ...config, interval }))}
          />
          <Select
            label="高周期"
            list={intervals}
            v={config.higher}
            set={(higher) => C(json({ ...config, higher }))}
          />
          <Select
            label="交易方向"
            list={{ long: '做多', short: '做空', both: '双向' }}
            v={config.side}
            set={(side) => C(json({ ...config, side }))}
          />
          <Select
            label="选用模型"
            list={{
              ...names,
              ...(typeof config.model === 'object' ? { embedded: '已嵌入模型' } : {}),
              ...Object.fromEntries(
                lib.versions
                  .filter((v: Dict) => v.kind === 'model')
                  .map((x: Dict) => [x.id, x.name + ' · ' + time(x.ts, true)]),
              ),
            }}
            v={typeof config.model === 'object' ? 'embedded' : config.model}
            set={(k) => {
              if (k !== 'embedded') C(json({ ...config, model: k }))
            }}
          />
        </div>
      )}
      <label>
        规则配置 · JSON
        <textarea spellCheck={false} value={raw} rows={14} onChange={(e) => C(e.target.value)} />
      </label>
      <details>
        <summary>规则说明</summary>
        <small>
          {kind === 'strategy'
            ? 'all 全部成立，any 至少一个，sequence 按先后顺序，within 为有效根数。targets 按 R 倍数和总仓百分比分批退出，adds 加仓。费用与滑点单位为基点。'
            : '权重按总和归一化。lookback 设置事件回溯根数，thresholds 为因子设置 long、short 数值和 invert 反向开关，veto 可选 oppositeHigher、oppositeStructure。'}
        </small>
        <Raw label="SMC 参数示例" value={defaultsSMC} />
      </details>
      <div className="row">
        {['validate', 'save'].map((action) => (
          <button
            className={action === 'save' ? 'accent' : ''}
            key={action}
            onClick={() =>
              void run(async () => {
                const r = await api('strategy_library', { kind, name, action, config: JSON.parse(raw) })
                T(r.id ? '已保存 · ' + r.id.slice(0, 8) : '配置校验通过')
                if (r.id) V(r.id)
              })
            }
          >
            {action === 'save' ? '保存新版本' : '校验规则'}
          </button>
        ))}
      </div>
      <small>{note || '保存后保留旧版本。也可以在聊天中描述策略，让助手生成配置。'}</small>
    </>
  )
}

function Summary({ s }: { s: Dict }) {
  return (
    <KV
      values={{
        已结束: s.count,
        净胜率: s.winRate == null ? '—' : fmt(s.winRate, 2) + '%',
        赢亏平: [s.wins, s.losses, s.even].join(' / '),
        净损益: fmt(s.net, 3),
        盈亏比: fmt(s.payoff, 2),
        利润因子: fmt(s.profitFactor, 2),
        每笔期望: fmt(s.expectancy, 3),
        最大连亏: s.maxLossStreak,
      }}
    />
  )
}
function Curve({ data }: { data: Dict[] }) {
  const ys = data.map((p) => p.equity),
    min = Math.min(...ys),
    max = Math.max(...ys)
  return (
    <div className="rs-box">
      <div className="between">
        <b>权益曲线</b>
        <small>
          {fmt(min, 2)} – {fmt(max, 2)}
        </small>
      </div>
      <svg role="img" aria-label="权益变化" width="100%" viewBox="0 0 300 96">
        <path d="M0 4H300 M0 48H300 M0 92H300" stroke="var(--line)" fill="none" />
        <polyline
          points={ys
            .map((y, i) =>
              [(i * 300) / Math.max(1, ys.length - 1), 92 - ((y - min) * 88) / (max - min || 1)].join(','),
            )
            .join(' ')}
          fill="none"
          stroke={ys.at(-1)! >= ys[0] ? 'var(--green)' : 'var(--red)'}
          strokeWidth="1.6"
        />
      </svg>
      <div className="between">
        <small>{date(data[0].time)}</small>
        <small>{date(data.at(-1)!.time)}</small>
      </div>
    </div>
  )
}
function TestReport({ r, go, run }: { r: Dict; go: (n: number) => void; run: Context['run'] }) {
  const [replay, R] = useState<Dict>()
  const s = r.summary
  return (
    <>
      <div className="between">
        <b>
          {r.symbol} · {r.rule.interval} · 模拟
        </b>
        <small>
          {date(r.from)} — {date(r.to - 1)}
        </small>
      </div>
      <div className="rs-grid">
        <div className="rs-box">
          <small>权益收益</small>
          <b className={'rs-number ' + tone(s.returnPct)}>{signed(s.returnPct)}</b>
        </div>
        <div className="rs-box">
          <small>最大回撤</small>
          <b className="rs-number">{fmt(s.drawdown, 2)}%</b>
        </div>
      </div>
      {r.curve.length > 0 && <Curve data={r.curve} />}
      <Summary s={s} />
      <KV
        values={{
          手续费: fmt(s.fees, 4),
          资金费: fmt(s.funding, 4),
          未平仓: r.open ? '有 · 不计胜率' : '无',
          保守处理: s.ambiguous + ' 次',
          细周期回放: r.refined,
          资金费估算: s.approxFunding,
        }}
      />
      <small>
        收盘确认，下一根开盘模拟。费率 {r.rule.feeBps} bp，滑点 {r.rule.slippageBps}{' '}
        bp。权益含浮盈亏，未模拟杠杆强平。区间末持仓保留。
      </small>
      {r.warnings?.map((w: string, idx: number) => (
        <small className="warn" key={idx}>
          {w}
        </small>
      ))}
      <details>
        <summary>样本内与样本外 · {date(r.split)} 分界</summary>
        <b>样本内</b>
        <Summary s={r.inSample} />
        <b>样本外</b>
        <Summary s={r.outOfSample} />
        <small>跨界交易 {r.crossSplit} 笔，仅纳入总体统计。</small>
      </details>
      <details>
        <summary>月度权益变动</summary>
        {Object.entries(r.monthly).map(([m, x]: [string, any]) => (
          <div className="between" key={m}>
            {m}
            <b className={tone(x)}>{signed(x, '')}</b>
          </div>
        ))}
      </details>
      <Raw label="本次规则及参数" value={r.rule} />
      <b>逐笔回放</b>
      {r.trades.map((x: Dict, j: number) => (
        <details key={x.start}>
          <summary>
            {time(x.start, true)}　{x.side === 'long' ? '多' : '空'}　
            <span className={tone(x.net)}>{signed(x.net, '')}</span>
          </summary>
          {x.legs.map((l: Dict, k: number) => (
            <div className="between" key={k}>
              <small>
                {time(l.time, true)} · {l.reason}
              </small>
              {fmt(l.qty, 6)} @ {fmt(l.price)}
            </div>
          ))}
          <button
            onClick={() =>
              void run(async () => R(await api('researchReplay', { id: r.id, index: r.offset + j })))
            }
          >
            查看图表
          </button>
          {replay?.trade.start === x.start && replay!.bars.length > 0 && (
            <Plot
              bars={replay!.bars}
              over={[]}
              levels={false}
              sub="volume"
              positions={[]}
              orders={[]}
              trades={x.legs.map((l: Dict) => ({
                ...l,
                side: ['开仓', '加仓'].includes(l.reason) === (x.side === 'long') ? 'BUY' : 'SELL',
              }))}
            />
          )}
        </details>
      ))}
      <Pager r={r} go={go} />
    </>
  )
}
function Backtest(ctx: Context & { lib: Dict }) {
  const [version, V] = useState(''),
    [a, A] = useState(date(Date.now() - 90 * day)),
    [b, B] = useState(date(Date.now())),
    t = useTask(ctx.nav.jobId)
  const strategies = ctx.lib.versions.filter((x: Dict) => x.kind === 'strategy')
  const reports = ctx.lib.reports
  const config = strategies.find((x: Dict) => x.id === version)?.config || example
  return (
    <>
      <Select
        label="策略版本"
        v={version}
        set={V}
        list={{
          '': '示例 · 突破回踩',
          ...Object.fromEntries(strategies.map((x: Dict) => [x.id, x.name + ' · ' + stamp(x.ts)])),
        }}
      />
      <small>
        {config.interval} / {config.higher}　初始资金 {config.capital}　
        {config.side === 'long' ? '多头' : config.side === 'short' ? '空头' : '双向'}
      </small>
      <div className="row tags">
        {[30, 90, 365, 1095, 1825].map((n) => (
          <button
            key={n}
            onClick={() => {
              A(date(Date.now() - n * day))
              B(date(Date.now()))
            }}
          >
            {n < 365 ? n + '天' : n / 365 + '年'}
          </button>
        ))}
      </div>
      <div className="rs-grid">
        <label>
          开始日期
          <input type="date" value={a} onChange={(e) => A(e.target.value)} />
        </label>
        <label>
          结束日期
          <input type="date" max={date(Date.now())} value={b} onChange={(e) => B(e.target.value)} />
        </label>
      </div>
      <small>北京时间 · 自动补齐缺失行情和指标预热数据。实际范围以数据覆盖为准。</small>
      <button
        className="accent"
        disabled={t.active || !a || !b || a > b}
        onClick={() =>
          void t.run('strategy_backtest', {
            market: ctx.m,
            symbol: ctx.s,
            from: start(a),
            to: Math.min(Date.now(), start(b) + day),
            ...(version ? { version } : { config }),
          })
        }
      >
        <Play size={14} />
        运行回测
      </button>
      {t.ui}
      {reports.length > 0 && (
        <Select
          label="历史报告"
          v=""
          set={(k) => {
            if (k) void t.open(k)
          }}
          list={{
            '': '选择已保存的报告',
            ...Object.fromEntries(
              reports.map((x: Dict) => [x.id, (JSON.parse(x.ref)[3] || '') + '　' + stamp(x.ts)]),
            ),
          }}
        />
      )}
      {t.result?.summary && (
        <TestReport
          key={t.job!.id}
          r={{ ...t.result, id: t.job!.id }}
          run={ctx.run}
          go={(n) => void t.open(t.job!.id, n)}
        />
      )}
    </>
  )
}
function Live(ctx: Context) {
  const [offset, O] = useState(0),
    [version, V] = useState(''),
    [days, D] = useState('7'),
    [syncFrom, setFrom] = useState(date(Date.now() - 6 * 86400000)),
    [syncTo, setTo] = useState(date(Date.now())),
    [snap, S] = useState<Dict>(),
    [choice, C] = useState<Dict>({})
  const state = ctx.status.recording || {}
  const { data: r, error } = useData(
    ctx.status.connected ? 'strategy_performance' : '',
    { offset, version },
    0,
    ctx.rev + (state.last || 0),
  )
  if (!ctx.status.connected) return <div className="quiet">连接 Agentic 后可复盘 U 本位实盘交易。</div>
  return (
    <>
      <div className="rs-box">
        <b>U 本位 · {state.stream ? '成交推送已连接' : '只读查询对账'}</b>
        <small>
          上次对账 {stamp(state.last)}　{state.syncing ? '正在同步…' : ''}
        </small>
        {state.error && <small>{state.error}</small>}
        {state.notice && <small className="warn">{state.notice}</small>}
        {!!state.gaps?.length && (
          <details className="warn">
            <summary>成交补录有 {state.gaps.length} 个时段存在缺口</summary>
            {state.gaps.map((gap: string, i: number) => (
              <p key={i}>{gap}</p>
            ))}
          </details>
        )}
        {days === 'custom' && (
          <div className="two">
            <label>
              开始日期
              <input type="date" value={syncFrom} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              结束日期
              <input type="date" value={syncTo} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
        )}
        <div className="row">
          <select aria-label="对账天数" value={days} onChange={(e) => D(e.target.value)}>
            {[7, 30, 90].map((x) => (
              <option key={x} value={x}>
                近 {x} 天
              </option>
            ))}
            <option value="custom">自选日期</option>
          </select>
          <button
            onClick={() =>
              void ctx.run(() =>
                api(
                  'researchReconcile',
                  days === 'custom'
                    ? { from: start(syncFrom), to: start(syncTo) + 86400000 }
                    : { days: +days },
                ),
              )
            }
          >
            {state.syncing ? '排队补录' : '补录对账'}
          </button>
          <button onClick={() => void ctx.run(() => api('researchCapture'))}>补算快照</button>
        </div>
      </div>
      <Wait ready={r} error={error}>
        {r && (
          <>
            <Select
              label="统计口径"
              list={{
                '': '全部策略',
                ...Object.fromEntries(r.versions.map((x: Dict) => [x.id, x.name + ' · ' + stamp(x.ts)])),
              }}
              v={version}
              set={(k) => {
                V(k)
                O(0)
              }}
            />
            <small>
              {version
                ? '当前仅汇总已归属至该策略的已平仓交易。'
                : '按币安 realizedPnl 直接汇总全部已平仓交易（含未归属及抵扣币种手续费交易）。'}
            </small>
            <Summary s={r.summary} />
            {!!Object.keys(r.summary.extraFees || {}).length && (
              <small>
                其他币种手续费（未折算计入净损益）：
                {Object.entries(r.summary.extraFees)
                  .map(([asset, amt]) => `${asset} ${fmt(amt, 6)}`)
                  .join(' · ')}
              </small>
            )}
            <Raw label="按计价币统计" value={r.summary.byQuote} />
            <small>
              {r.coverage ? stamp(r.coverage.from) + ' — ' + stamp(r.coverage.to) : '暂无完整对账区间'}
              　未归属 {r.unassigned}　持仓中 {r.openCount ?? r.unverified}
            </small>
            {r.trades.map((x: Dict) => (
              <details key={x.key}>
                <summary>
                  {x.symbol} · {x.side === 'long' ? '多' : '空'}　{time(x.start, true)}　
                  {x.end ? signed(x.net, '') : '持仓中'}
                </summary>
                {!!x.issues?.length && <small>{x.issues.join(' · ')}</small>}
                <KV
                  values={{
                    毛损益: fmt(x.gross),
                    手续费: fmt(x.fees),
                    ...(Object.keys(x.extraFees || {}).length
                      ? {
                          其他手续费: Object.entries(x.extraFees)
                            .map(([asset, amt]) => `${fmt(amt, 6)} ${asset}`)
                            .join(' / '),
                        }
                      : {}),
                    资金费: fmt(x.funding),
                    成交: x.fills.length,
                  }}
                />
                {x.candidates?.map((c: Dict) => (
                  <div key={c.version}>
                    <b>
                      {c.name} · {c.similarity}%
                    </b>
                    <small>
                      {' '}
                      {c.matched ? '规则命中' : '部分相符'}　{c.passed.join('、')}
                    </small>
                  </div>
                ))}
                <Select
                  label="策略归属 · 需本人确认"
                  v={choice[x.key] ?? x.version}
                  set={(k) => C({ ...choice, [x.key]: k })}
                  list={{
                    '': '未归属',
                    ...Object.fromEntries(r.versions.map((v: Dict) => [v.id, v.name + ' · ' + stamp(v.ts)])),
                  }}
                />
                <button
                  onClick={() =>
                    void ctx.run(
                      () => api('researchAssign', { key: x.key, version: choice[x.key] ?? x.version }),
                      '归属已更新',
                    )
                  }
                >
                  确认归属
                </button>
                {x.fills.map((f: Dict, i: number) => (
                  <div className="between" key={i}>
                    <small>
                      {time(f.time, true)}　{fmt(f.qty)} @ {fmt(f.price)}
                    </small>
                    {x.snaps[i] ? (
                      <button
                        onClick={() =>
                          void ctx.run(async () =>
                            S({ id: x.snaps[i], v: await api('researchSnapshot', { id: x.snaps[i] }) }),
                          )
                        }
                      >
                        快照
                      </button>
                    ) : (
                      <small>等待快照</small>
                    )}
                  </div>
                ))}
                {snap && x.snaps.includes(snap.id) && (
                  <Raw label={snap.v.rebuilt ? '补算快照' : '成交快照'} value={snap.v} />
                )}
              </details>
            ))}
            <div className="between">
              <button disabled={!offset} onClick={() => O(offset - 30)}>
                上一页
              </button>
              <small>共 {r.total} 笔</small>
              <button disabled={offset + 30 >= r.total} onClick={() => O(offset + 30)}>
                下一页
              </button>
            </div>
          </>
        )}
      </Wait>
    </>
  )
}

const types: Dict = {
  klines: '交易 K 线',
  metrics: '持仓量与多空比',
  fundingRate: '资金费率',
  markPriceKlines: '标记价格',
}
function DataCenter(ctx: Context) {
  const t = useTask(ctx.nav.jobId)
  const { data: r, error } = useData(
    'market_history',
    { action: 'inventory' },
    0,
    ctx.rev + (t.job?.state === 'done' ? t.job.updated : 0),
  )
  const [dir, L] = useState(''),
    [limit, G] = useState(''),
    [custom, C] = useState(''),
    [periodsList, P] = useState(['15m', '1h', '4h', '1d']),
    [kinds, K] = useState(['klines', 'metrics', 'fundingRate']),
    [scope, Q] = useState('core')
  const [preview, F] = useState<Dict>(),
    [clean, X] = useState(''),
    [until, U] = useState(date(Date.now())),
    [policy, Y] = useState('3'),
    [since, A] = useState(date(Date.now() - day * 365)),
    [policies, B] = useState<Dict[]>(),
    [filter, M] = useState<Dict>({}),
    [gaps, Z] = useState<Dict>(),
    [recheck, H] = useState(false)
  if (!r) return <Wait ready={false} error={error} />
  const cfg = r.cfg,
    rules = policies ?? cfg.policies
  const pairs =
    scope === 'core'
      ? ['um:BTCUSDT', 'um:ETHUSDT', 'spot:BTCUSDT', 'spot:ETHUSDT']
      : scope === 'watch'
        ? (ctx.status.watch ?? []).filter((p: string) => !p.startsWith('cm:'))
        : scope === 'current'
          ? [ctx.m + ':' + ctx.s]
          : custom
              .split(/[\s,，]+/)
              .filter(Boolean)
              .map((s) => ctx.m + ':' + s.toUpperCase())
  const plans: Dict[] = []
  for (const pair of pairs) {
    const [market, symbol] = pair.split(':')
    for (const kind of kinds) {
      if (kind !== 'klines' && market === 'spot') continue
      for (const interval of ['metrics', 'fundingRate'].includes(kind) ? ['5m'] : periodsList)
        plans.push({ market, symbol, kind, interval })
    }
  }
  const key = json({ plans, rules })
  const setting = async (extra: Dict) =>
    await api('researchSettings', {
      cfg: { ...cfg, policies: rules, dir: dir || cfg.dir, gib: limit ? +limit : cfg.gib, ...extra },
    })
  const toggle = (list: string[], k: string) =>
    list.includes(k) ? list.filter((x) => x !== k) : [...list, k]
  return (
    <>
      <div className="rs-box">
        <div className="between">
          <strong>
            <Database size={14} /> 行情库
          </strong>
          <small>
            {bytes(r.bytes)} / {cfg.gib} GiB
          </small>
        </div>
        <progress max={cfg.gib * 1024 ** 3} value={r.bytes} />
        <small>
          {cfg.enabled ? '每日增量已启用' : '尚未启用每日增量'} · {cfg.plans.length} 个数据集
        </small>
      </div>
      <details>
        <summary>存储与保存期限</summary>
        <label>
          行情目录 · 更换后保留原目录备份
          <input value={dir || cfg.dir} onChange={(e) => L(e.target.value)} />
        </label>
        <label>
          容量上限 GiB
          <input type="number" step="0.1" value={limit || cfg.gib} onChange={(e) => G(e.target.value)} />
        </label>
        <small>默认 BTC、ETH 两个市场 5 年，自选 3 年，其他按需缓存。优先使用最上方匹配规则。</small>
        <div className="rs-grid">
          <Select
            label="市场"
            list={{ '': '不限', spot: '现货', um: '永续' }}
            v={filter.market || ''}
            set={(market) => M({ ...filter, market })}
          />
          <label>
            交易对
            <input
              placeholder="不限"
              value={filter.symbol || ''}
              onChange={(e) => M({ ...filter, symbol: e.target.value.trim().toUpperCase() })}
            />
          </label>
          <Select
            label="类型"
            list={{ '': '不限', ...types }}
            v={filter.kind || ''}
            set={(kind) => M({ ...filter, kind })}
          />
          <Select
            label="周期"
            list={{ '': '不限', ...intervals, event: '费率事件' }}
            v={filter.interval || ''}
            set={(interval) => M({ ...filter, interval })}
          />
        </div>
        <Select
          label="保留期限"
          v={policy}
          set={Y}
          list={{ 1: '1 年', 3: '3 年', 5: '5 年', all: '全部', date: '自定义起始日期' }}
        />
        {policy === 'date' && <input type="date" value={since} onChange={(e) => A(e.target.value)} />}
        <button
          onClick={() =>
            B([
              {
                match: Object.fromEntries(Object.entries(filter).filter(([, v]) => v)),
                years: ['all', 'date'].includes(policy) ? policy : +policy,
                ...(policy === 'date' ? { since: start(since) } : {}),
              },
              ...rules,
            ])
          }
        >
          添加规则
        </button>
        {rules.map((p: Dict, j: number) => (
          <div className="between" key={j}>
            <small>
              {Object.values(p.match).join(' · ') || '全部'}　
              {p.since ? date(p.since) : p.years === 'all' ? '永久' : p.years + ' 年'}
            </small>
            <button onClick={() => B(rules.filter((_: Dict, k: number) => k !== j))}>移除</button>
          </div>
        ))}
        <div className="row tags">
          <button
            className="accent"
            onClick={() =>
              void ctx.run(async () => {
                await setting({})
                B(undefined)
              }, '存储配置已更新')
            }
          >
            保存配置
          </button>
          {cfg.plans.length > 0 && (
            <button onClick={() => void ctx.run(() => setting({ enabled: !cfg.enabled }))}>
              {cfg.enabled ? '关闭' : '启用'}每日增量
            </button>
          )}
        </div>
      </details>
      <b>批量建库</b>
      <Options
        value={scope}
        items={{ core: '核心币', watch: '自选', current: '当前', list: '自定义' }}
        onChange={Q}
      />
      {scope === 'list' && (
        <label>
          当前市场交易对，逗号分隔
          <input value={custom} onChange={(e) => C(e.target.value)} placeholder="SOLUSDT,BNBUSDT" />
        </label>
      )}
      <div className="row tags">
        {Object.keys(periods).map((i) => (
          <button key={i} aria-pressed={periodsList.includes(i)} onClick={() => P(toggle(periodsList, i))}>
            {i}
          </button>
        ))}
      </div>
      <div className="row tags">
        {Object.entries(types).map(([k, name]) => (
          <button key={k} aria-pressed={kinds.includes(k)} onClick={() => K(toggle(kinds, k))}>
            {name}
          </button>
        ))}
      </div>
      <div className="row tags">
        <button
          disabled={!plans.length || t.active}
          onClick={() =>
            void ctx.run(async () => {
              if (policies) throw Error('请先保存期限规则')
              F({ ...(await api('market_history', { action: 'preview', plans })), key })
            })
          }
        >
          预估下载
        </button>
        <button aria-pressed={recheck} onClick={() => H(!recheck)}>
          复核历史归档
        </button>
      </div>
      {preview?.key === key && preview && (
        <div className="rs-box">
          <b>{preview.requests.length} 个数据集</b>
          <small>
            首次全量约下载 {bytes(preview.download)}，占用约 {bytes(preview.bytes)}
            。实际增量依赖缓存和上市日期。
          </small>
          <button
            className="accent"
            disabled={t.active}
            onClick={() =>
              void ctx.run(async () => {
                const merged = [
                  ...new Map(
                    [...cfg.plans, ...plans].map((x) => [
                      [
                        x.market,
                        x.symbol,
                        x.kind,
                        ['fundingRate', 'metrics'].includes(x.kind) ? '' : x.interval,
                      ].join(':'),
                      x,
                    ]),
                  ).values(),
                ]
                await setting({ enabled: true, plans: merged })
                await t.run('market_history', { action: 'sync', plans, recheck })
              })
            }
          >
            开始同步并加入每日增量
          </button>
        </div>
      )}
      {cfg.plans.length > 0 && (
        <details>
          <summary>管理每日同步列表</summary>
          {cfg.plans.map((x: Dict, j: number) => (
            <div className="between" key={j}>
              <small>
                {x.market} · {x.symbol} · {types[x.kind]} · {x.interval}
              </small>
              <button
                onClick={() =>
                  void ctx.run(() => setting({ plans: cfg.plans.filter((_: Dict, i: number) => i !== j) }))
                }
              >
                移除
              </button>
            </div>
          ))}
          <button
            disabled={t.active}
            onClick={() => void t.run('market_history', { action: 'sync', plans: cfg.plans, recheck })}
          >
            同步全部
          </button>
        </details>
      )}
      {t.ui}
      {t.result && (
        <>
          <div className="between">同步完成　待核实 {t.result.incomplete} 项</div>
          <Raw label="同步明细" value={t.result.results} />
        </>
      )}
      <b>本地覆盖 · {r.rows.length} 项</b>
      {r.rows.map((x: Dict) => (
        <details key={x.k}>
          <summary>
            {x.symbol} · {x.market === 'um' ? '永续' : '现货'} · {types[x.kind]} {x.interval}
          </summary>
          <small>
            {stamp(x.first)} — {stamp(x.last)}
          </small>
          <div className="between">
            <span>
              {x.n} 条 · {bytes(x.bytes)}
            </span>
            <b>{x.coverage == null ? '按结算事件' : fmt(x.coverage, 2) + '%'}</b>
          </div>
          <div className="row tags">
            <button
              onClick={() =>
                void ctx.run(async () =>
                  Z({
                    k: x.k,
                    rows: await api('market_history', {
                      ...x,
                      action: 'gaps',
                      from: x.first,
                      to: x.last + (periods[x.interval as keyof typeof periods] || 1) * 1000,
                    }),
                  }),
                )
              }
            >
              查缺口
            </button>
            <button
              disabled={t.active}
              onClick={() =>
                void t.run('market_history', {
                  action: 'sync',
                  plans: [x],
                  from: x.first,
                  to: Date.now(),
                  recheck,
                })
              }
            >
              补齐
            </button>
            <button onClick={() => X(x.k)}>清理</button>
          </div>
          {gaps?.k === x.k && (
            <small>
              {gaps?.rows.length
                ? gaps.rows.map((g: Dict) => stamp(g.from) + ' 至 ' + stamp(g.to)).join(' · ')
                : '所选区间未检测到缺口'}
            </small>
          )}
          {clean === x.k && (
            <div className="rs-box">
              <label>
                只删除该项早于以下日期的行情
                <input
                  type="date"
                  max={date(Date.now() + day)}
                  value={until}
                  onChange={(e) => U(e.target.value)}
                />
              </label>
              <small>保留交易与策略报告。每日同步可能重新下载受保护区间。</small>
              <div className="row">
                <button onClick={() => X('')}>取消</button>
                <button
                  className="neg"
                  onClick={() =>
                    void ctx.run(async () => {
                      await api('researchPurge', { ...x, before: start(until) })
                      X('')
                    })
                  }
                >
                  确认删除行情
                </button>
              </div>
            </div>
          )}
        </details>
      ))}
    </>
  )
}
export function ResearchPanel(ctx: Context) {
  const [tab, T] = useState(ctx.nav.tab || 'score')
  const library = useData('strategy_library', { action: 'list' }, 0, ctx.rev)
  const jobs = useData('researchTasks', {}, 3000, ctx.rev)
  const lib = library.data,
    local = { ...ctx, nav: { ...ctx.nav, jobId: tab === ctx.nav.tab ? ctx.nav.jobId : undefined } }
  return (
    <div className="rs-panel">
      <div className="between">
        <b>策略研究</b>
        <small>
          {tab === 'live' ? 'Agentic · 永续' : ctx.s + ' · ' + (ctx.m === 'um' ? '永续' : '现货')}
        </small>
      </div>
      <div className="rs-tabs">
        {Object.keys(tabs).map((k) => (
          <button key={k} aria-pressed={tab === k} onClick={() => T(k)}>
            {tabs[k]}
          </button>
        ))}
      </div>
      {jobs.data?.length > 0 && (
        <details>
          <summary>任务记录 · {jobs.data.filter(jobRunning).length} 正在处理</summary>
          {jobs.data.map((j: Dict) => (
            <div className="rs-box" key={j.id}>
              <div className="between">
                <small>{stamp(j.created)}</small>
                {j.op !== 'capture' && (
                  <button
                    onClick={() =>
                      ctx.go('策略研究', {
                        tab: j.op === 'sync' ? 'history' : j.op,
                        ...j.nav,
                        jobId: j.id,
                        navId: 'task-' + ++taskNavigationId,
                      })
                    }
                  >
                    查看任务
                  </button>
                )}
              </div>
              <JobBar
                j={j}
                action={(action) => void ctx.run(() => api('research_job', { id: j.id, action }))}
              />
            </div>
          ))}
        </details>
      )}
      <Wait ready={lib} error={library.error}>
        {lib &&
          (tab === 'smc' ? (
            <Smc {...local} />
          ) : tab === 'score' ? (
            <Scores {...local} lib={lib} />
          ) : tab === 'library' ? (
            <Library {...local} lib={lib} />
          ) : tab === 'backtest' ? (
            <Backtest {...local} lib={lib} />
          ) : tab === 'live' ? (
            <Live {...local} />
          ) : (
            <DataCenter {...local} />
          ))}
      </Wait>
    </div>
  )
}
