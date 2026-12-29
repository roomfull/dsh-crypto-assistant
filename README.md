<div align="center">

<img src="./assets/banner.png" alt="DSH 币圈助手 (dsh-crypto-assistant)" width="100%" />

# DSH 币圈助手 · `dsh-crypto-assistant`

**装进 DeepSeek Harness 侧栏与对话的加密市场看盘、SMC 量化回测与本人确认交易工作台**

[![DSH Plugin](https://img.shields.io/badge/DeepSeek_Harness-Plugin-f59e0b?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![Release](https://img.shields.io/github/v/release/roomfull/dsh-crypto-assistant?style=flat-square&color=10b981)](https://github.com/roomfull/dsh-crypto-assistant/releases)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.22-339933?style=flat-square)](https://nodejs.org/)
[![Agent Tools](https://img.shields.io/badge/Agent_Tools-21_Built--in-3b82f6?style=flat-square)](#ai-对话提示词与工具集)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](./LICENSE)

[30 秒安装](#30-秒快速安装) · [界面预览](#界面实拍预览) · [核心能力](#为什么用币圈助手) · [策略研究与回测](#策略研究与本机回测引擎) · [AI 对话示例](#ai-对话提示词与工具集) · [安全与 OAuth 说明](#安全边界与-oauth-客户端配置)

</div>

---

> **开源与免责声明**：本项目为社区独立开发的开源插件（[MIT License](./LICENSE)），与币安（Binance）或任何第三方客户端无官方隶属、授权或背书关系。所有行情指标、SMC 结构、多因子评分与历史回测仅用于技术与量化规则研究，不构成任何投资或交易建议，实盘操作风险由用户本人自行承担。

## 为什么用币圈助手？

- **免登录即用的专业看盘侧栏**：安装即直连现货与 U 本位 / 币本位公开行情流。支持 1 分钟至 1 周 K 线、MA / EMA / BOLL / MACD / RSI / KDJ / ATR、支撑压力位、实时盘口深度、1 / 5 / 15 分钟短时涨跌与放量异动雷达、永续资金费率、持仓量（OI）、期现基差、多空比以及币安公告 + PANews 快讯聚合。
- **纯本机 SQLite 驱动的 SMC 与量化回测**：内置独立 Worker 规则引擎，无需消耗大模型 Token 即可在侧栏一键识别 **BOS / CHoCH / FVG / 订单块（OB）/ 流动性扫取**，运行 **SMC · 趋势 · 量价 · 资金** 四维多因子评分排行，并基于币安官方公开历史归档执行含样本内外切分、资金费与滑点计入的策略回测与实盘成交归因复盘。
- **21 个 AI 对话工具 + 多会话协同与侧栏联动**：在聊天中一句话让模型扫全市场放量品种、一步直返结构与多因子评分（`waitMs`）、轻量截取盘中 K 线尾部（`tailLimit`）、生成策略 JSON 并跑 90 天回测，或通过声明式 JSON 条件挂零 Token 盯盘哨兵（`hook_manage`）；旁观会话只读查询绝不抢占主值班会话的唤醒路由，每轮回答自动挂载侧栏跳转入口。
- **双通道物理隔离交易护栏 + Bark 手机零 Token 直推**：原生 `tool_execute` 写操作（下单、撤单、调杠杆、改模式、划转等）永远只生成**待本人点击的确认卡片**；受控自主交易正门 `trade_plan`（U 本位永续，支持 USDT / USDC 保证金）默认关闭（`手动确认`），仅在本人于侧栏显式开启 `AI 自主 · 模拟盘` 或绑定真实 UID 的 `AI 自主 · 实盘` 时运行，强制由本地程序托管止损保护与独立硬风控校验，并支持通过 **Bark** 将开平仓成交、净盈亏结算与风控告警零 Token 直推手机；本地凭据采用 `scrypt + AES-256-GCM` 加密落盘。

---

## 界面实拍预览

| 全市场全景与短线异动雷达 | K 线指标与 SMC 聪明钱结构叠加 |
| :---: | :---: |
| <img src="./assets/screenshots/01-market-radar.png" alt="全市场全景与异动雷达" width="380" /> | <img src="./assets/screenshots/02-chart-smc.png" alt="K线指标与SMC结构叠加" width="380" /> |
| **四维多因子评分排行** | **历史策略回测与权益曲线** |
| <img src="./assets/screenshots/03-research-score.png" alt="多因子评分排行" width="380" /> | <img src="./assets/screenshots/04-research-backtest.png" alt="历史策略回测" width="380" /> |
| **本人确认拟单与保证金换算** | **本地加密凭据库与自定义 OAuth 配置** |
| <img src="./assets/screenshots/05-manual-trading.png" alt="本人确认拟单" width="380" /> | <img src="./assets/screenshots/06-security-oauth.png" alt="本地加密凭据与OAuth配置" width="380" /> |

---

## 30 秒快速安装

需使用支持插件及 `node:sqlite` 的 DeepSeek Harness（Node.js `>= 22.22`，Windows 与 macOS 通用同一个插件包）。使用 Web 或自定义配置档时，将下方命令中的 `desktop` 替换为你的 profile 名称。

### 方式一：通过 GitHub Release 预构建包安装（推荐）

固定版本、免编译，且完全跳过安装期脚本执行（含模拟盘旧表 `update_time → updated_at` 与早期持仓 `created_at` 自动无损迁移，无需重置模拟盘；升级前建议先备份本地数据库）：

```sh
dsh plugin --profile desktop add https://github.com/roomfull/dsh-crypto-assistant/releases/download/v3.3.7/dsh-crypto-assistant-3.3.7.tgz --ignore-scripts
```

### 方式二：直接从 GitHub 仓库一键安装

仓库已随附预编译产物 `lib/`，无需本机额外构建即可直装：

```sh
dsh plugin --profile desktop add github:roomfull/dsh-crypto-assistant
```

### 方式三：通过 DSH 插件市场安装

在 [dsh-market](https://github.com/dsh-market/dsh-market) 插件市场中搜索 **`dsh-crypto-assistant`** 或 **「币圈助手」** 一键安装。

> 安装完成后请保存当前会话，**完全退出并重新启动 DeepSeek Harness**。打开右侧栏选择 **「币圈助手」** 标签页，或点击会话页顶部的 **「币圈」** 按钮即可使用（无需登录交易所账户即可查看全部公开行情与策略研究功能）。

---

## 功能全景导览

| 模块 | 在哪里操作 | 核心能力说明 |
| --- | --- | --- |
| **全市场与扫描** | 顶部「市场」 | 切换永续或现货、收藏自选、过滤成交额。默认展示 USDT 计价，支持切换「USDC 计价」与「全部计价」；内置 1 / 5 / 15 分钟短时涨跌、成交额放量倍数与 5 分钟 OI 异动排行。 |
| **专业 K 线与盘口** | 点击任意交易对 →「行情」 | 1 分钟至 1 周周期；主图叠加 MA、EMA、BOLL、支撑压力及 SMC 图层（BOS / CHoCH、FVG、OB、扫取），副图切换成交量、MACD、RSI、KDJ、ATR；盘口页展示买卖深度与逐笔成交。 |
| **合约衍生品指标** | 永续 →「行情 → 合约数据」 | 汇总标记价、指数价、资金费率与下次结算时间、持仓量（OI）、期现基差、全市场/大户多空比与主动买卖比。 |
| **公告与快讯** | 顶部「资讯」 | 按币种或关键词实时检索币安官方公告与 PANews 快讯（例如输入 `BTCUSDT` 自动按 `BTC` 过滤），点击直达原文。 |
| **本地价格与放量提醒** | 顶部「提醒」 | 支持价格上穿 / 下穿、5 分钟涨跌 % 与 5 分钟放量倍数提醒；越线触发侧栏与系统原生通知，同侧不重复告警，断线恢复后自动标注补报；「AI 唤醒与计划」按监控中、已暂停和历史记录分组管理事件哨兵与受控交易计划。 |
| **Bark 手机消息推送** | 顶部「设置 → Bark 手机消息推送」 | 本地 Node 内核零 Token 异步直推手机（休眠不漏报，异常绝不阻塞实盘挂单）；默认推送开/加仓分片合并成交、止盈止损净盈亏结算与风控告警，可选开启挂撤单、保护位移动、资金费/划转变动及模拟盘通知，支持一键测试连通。 |
| **账户查询与本地记录** | 顶部「账户」 | Agentic 子账户授权后可查现货、U 本位、币本位余额、持仓、当前委托、条件单、成交与资金费；操作日志按币安真实 UID 隔离归档并支持按筛选条件导出 CSV。 |
| **人工确认交易与原生工具** | 顶部「交易」 | 支持现货（含 OCO / OTOCO）、U 本位与币本位手动拟单、买一/卖一快捷填价、未登录杠杆保证金试算；「高级 → 原生工具」支持按中英文与业务域检索全部 MCP 原生工具 Schema 与最近回执。 |
| **智能追价平仓** | 「账户 → 资产持仓」 | 针对选定方向仓位，使用 `GTX`（Post-Only 只做 Maker）按买一/卖一自动追价减仓或平仓，支持设定等待间隔、追价次数、总时限及可选的到期后 15 秒窗口市价兜底。 |

---

## 策略研究与本机回测引擎

顶部 **「研究」** 包含六个子工作台，现货与 U 本位永续共用本机规则引擎——直接在侧栏点击即可运行，无需依赖云端大模型，且**研究任务绝不创建或提交任何真实交易**。

| 子工作台 | 用法与规则细节 |
| --- | --- |
| **结构分析（SMC）** | 默认左右各 2 根确认波段高低点，结构突破（BOS）与趋势转换（CHoCH）默认看收盘确认；订单块（OB）取突破前 12 根内最近反向 K 线，失衡区（FVG）与 OB 默认追踪至完全回补、失效或 200 根到期。 |
| **多因子评分排行** | 支持单币、自选或全市场范围，自由组合信号主周期与高周期趋势过滤。输出 0–100 条件满足分：综合模型默认权重为 **结构 35 / 趋势 25 / 量价 20 / 资金 20**（现货自动剔除资金项并归一化）。 |
| **策略库** | 内置模板一键克隆，支持表单 + JSON 编辑或由聊天助手按自然语言生成并校验，每次保存均生成不可变独立版本。 |
| **历史回测** | 按北京时间选定区间回测，只读取决策时刻已收盘的 K 线，信号在下一根开盘执行。支持按固定金额 / 资金比例 / 单笔风险 %（R 倍数）定仓、分批止盈、顺势加仓、保本上移与移动追踪止损；自动计入单边手续费、滑点及永续历史资金费结算，输出前 70% 样本内与后 30% 样本外对比及权益回撤曲线。 |
| **实盘成交复盘** | 只读同步已授权 Agentic 子账户的 U 本位成交与资金费（已实现盈亏 − 手续费 + 资金费），自动生成成交时刻行情快照、提示候选匹配策略，并支持人工确认策略版本归属。 |
| **历史数据中心** | 自动从[币安官方公开历史归档](https://github.com/binance/binance-public-data)与公开 API 拉取数据并校验 SHA-256，统一毫秒/微秒时间戳，写入本机 `market-data/binance-market-v1.sqlite`（默认容量上限 20 GiB，支持断点续传、缺口体检与目录迁移）。 |

---

## AI 对话提示词与工具集

插件共向 DSH 注册 **21 个对话工具** 与 **1 个内置领域技能（`crypto-assistant`）**。你可以直接在 DSH 聊天框里这样问：

- **市场异动扫描**：「列出永续市场 5 分钟成交额放量最大的前 10 个币，并说明样本覆盖率。」
- **技术面与结构分析**：「分析 BTCUSDT 永续 15 分钟的 SMC 结构，结合 4 小时趋势和当前资金费率、多空比给出客观数据摘要。」
- **自然语言生成策略并回测**：「保存一套 BTCUSDT 15 分钟突破回踩策略：4 小时多头，16 根内先有向上 BOS 后首次回踩 FVG，综合多头分至少 75；单笔风险为资金的 1%，订单块止损，1R 平半仓后推保本，剩余移动止损 1%。用最近 90 天数据跑回测并列出逐笔费用。」
- **资讯与公告检索**：「筛选最近与 ETH 有关的币安公告和 PANews 快讯。」
- **只读账户与原生工具查询**：「查询当前 Agentic 子账户的永续持仓，只查看不拟单。」「查找 `spot.orderListOtoco` 的原生参数定义并解释用途。」

<details>
<summary><b>展开查看全部 21 个内置工具清单与大数据分页机制</b></summary>

- **公开行情与资讯（6 个）**：`market_overview`、`market_chart`（支持 `tailLimit` 轻量截取最近 N 根 K 线，保留全量指标、支撑压力与有记忆迟滞的机械状态摘要 `regime`）、`market_derivatives`（支持自定义 `period` 周期 `5m..1d` 与 `limit` 条数 `4..96`）、`market_scanner`、`market_orderbook`（内置实时微观结构 `microstructure`：Stoikov 微观价、OFI 挂撤失衡、CVD/吸收识别、VPIN 毒性流与 1h/4h VWAP 及成交密集区）、`market_news`
- **量化研究与回测（7 个）**：`market_smc`（支持 `waitMs` 单步同步等待直返）、`market_score`（支持 `waitMs` 单步同步等待直返）、`strategy_library`、`strategy_backtest`、`strategy_performance`、`market_history`、`research_job`
- **零 Token 唤醒与受控交易计划（2 个）**：`hook_manage`（支持 `planId` 绑定 1:1 专属驻留管单 Subagent 零排队直投与 `episode` 连续成交世代事件时间证据链）、`trade_plan`（支持 `SMART_GTX` 动态贴盘、`entryZone` 区间梯队单、`trigger+entryBand` 激活均价带、`cancelIf` 毫秒级本币/跨币撤单护栏与 `toxicityShield` VPIN 瀑布避险；跨会话只读查询不抢占原值班唤醒路由）
- **本地提醒与续页（2 个）**：`alert_manage`、`binance_result_page`
- **授权账户与官方 MCP 桥接（4 个）**：`account_overview`、`account_orders`、`tool_search`、`tool_execute`

**超大结果持久化分页**：「设置 → 模型工具返回」默认完整返回单次查询结果；若开启「自定义每页字符数」（`>= 256`），超长结果会自动拆分为多页合法 JSON 持久化到本机 SQLite，模型可通过 `binance_result_page` 跨轮次、跨会话按页续读，在设置页可随时查看占用并一键清除分页缓存。

</details>

---

## 安全边界与 OAuth 客户端配置

### 1. OAuth 客户端标识与测试声明

- 插件内置的默认 OAuth 客户端标识**仅用于本地 MCP 协议兼容性联调与功能测试**（授权同意页可能显示第三方客户端名称）。该默认标识未获得交易所针对本插件的独立授权，随时可能被上游拒绝或撤销（例如返回 `3346001`）。
- **日常自用请替换为自有客户端配置**：打开侧栏 **「设置 → OAuth 客户端标识」**，填入你自行托管的 HTTPS 客户端元数据地址（仓库根目录附有标准 [client-metadata.json](./client-metadata.json) 模板，可直接部署到 GitHub Pages 或任意 HTTPS 静态站点），并可按需指定本地回环回调地址（如 `http://127.0.0.1:53782/callback`，留空则自动分配本机空闲端口的 `/callback`）。
- 切换客户端标识前需先断开当前连接；若遇到 `3346001`，请停止重试并核对[官方 Agentic MCP 支持说明](https://developers.binance.com/zh-CN/docs/agent-native/mcp-server/agentic)。

### 2. 本地加密与数据隐私

- **凭据加密存储**：首次连接前需在「设置」创建至少 6 位的本地解锁口令。OAuth 令牌与可选英文公告流只读 HMAC 凭据均通过随机盐 + `scrypt` 派生密钥、使用 **`AES-256-GCM`** 加密后存入 `$DSH_HOME/data/crypto-assistant/assistant.sqlite`（默认 `~/.dsh/data/crypto-assistant/`）。口令与派生密钥不落盘，退出 DSH 后自动重新锁定。
- **明文日志边界**：本地错误诊断日志 `mcp-errors.jsonl` 会自动脱敏 API Key、私钥、签名、令牌、密码与 Bark 推送设备密钥（公网 Bark 端点强制校验 HTTPS），但保留原始业务报错、UID、订单号等字段以便排障；导出的 CSV、策略库 `research.sqlite` 与分页缓存为本机明文数据，分享前请自行检查。查询结果进入对话上下文后将发送至你在 DSH 所选的模型服务商，使用云端模型前请留意账户隐私。

### 3. 交易确认与异常回查

- **双通道确认与硬风控边界**：原生 `tool_execute` 所有订单与撤单卡片均须本人亲手单击确认后提交（划转、密钥等敏感账户写操作额外在插件内复核）；`trade_plan` 仅在侧栏显式开启模拟盘或实盘授权模式后运行，强制要求入场必带止损、本地程序自动托管保护单并受单笔风险/总敞口/日亏红线硬约束。
- **结果未确认不锁死**：当网络超时或上游未返回明确受理/拒绝回执时，操作标记为「结果未确认」，插件**绝不自动盲目重发**，也不会锁死后续其他操作；可随时前往「账户 → 本地记录」点击「回查委托」或「回查设置」只读核实真实状态。

---

## 源码构建与自动化验证

3.3.7 新增工作区通用唤醒投递信箱（`intel/.wakeup_outbox.jsonl` 零 Schema 耦合直投、冷启动无损延迟投递、多信封方向/环境隔离与 inode 轮转安全）、持仓保护单移损后的纯价格死哨 AST 自动修剪与 `(planId, stopLossPrice)` 幂等尾仓补哨唤醒（`PLAN_RUNNER_HOOK_BOOTSTRAP`）、持仓研报指令差异直投（`PLAN_INTEL_DIRECTIVE_UPDATE`，感知主线证伪/转弱、开仓许可撤回、认错防守线与目标路径变更及同向主剧本权重回落）以及 `market_derivatives` 自定义周期 `period`（`5m..1d`）与 `limit`（`4..96`）；同时完整包含 3.3.5 持仓首笔成交基准锚定（`firstFillAt`）与 `wakeups.jsonl` 状态同步、3.3.4 `priority="RESEARCH"` 独立推演官分水岭哨兵的全生命周期焦点隔离与双向代码级权限护栏、3.3.3 实时订单流微观结构引擎 `MicrostructureEngine`（Stoikov 微观价、OFI、CVD/多空吸收识别、VPIN 毒性流、1h/4h VWAP 与成交密集区，含跨断流 61s 新世代 `epoch*` 与滚动 5m 指标无歧义对齐）、`market_chart` 有记忆迟滞机械状态摘要 `regime`（`trending / ranging / transition`、ADX14、CHOP14、NATR%14 与 `box24`）、`trade_plan` 五大量化执行原语（`SMART_GTX` 动态贴盘追价、`entryZone` 区间梯队单、`trigger + entryBand` 双向防误触扫低收回/突破均价带、`cancelIf` 毫秒级本币与跨币撤单护栏、`toxicityShield` VPIN 瀑布暂撤避险）、`hook_manage` 按 `planId` 1:1 专属驻留管单 Subagent 并发直投与 `episode` 亚秒级密封事件时间证据链（隔离标记价与真实成交价、进区前旧吸收不沿用、撤销不复活），以及工作区脱敏运行策略镜像；完整包含 3.2.10–3.2.14 实盘多笔分片成交/`avgPrice="0.00000"` 回查对账、`CLOSED` 迟到回执盈亏修正、`Decimal` 精确费率累加与 HTTP/2 流控扩容。以下命令用于本地构建和验证 3.3.7：

- **Bark 手机推送与故障隔离**：支持粘贴裸设备密钥、官方/局域网自建地址或 `curl` 示例；分片成交 2.5 秒合并推送、平仓结清精确计算 USDT/USDC 净盈亏，5xx 单次重试、超时或失败绝不阻塞实盘交易与保护单，界面与日志全程脱敏设备密钥。
- **原生 HTTP/2 多路复用与网络自愈**：`H2FetchPool` 单飞 ALPN 建连复用单条 TLS 连接并内置 25 秒 H2 PING 保活（支持 `NODE_USE_ENV_PROXY` 代理旁路与非 H2 回退）；严格遵守零字节安全重试边界（仅握手前断连与 `REFUSED_STREAM` 自动自愈，已发出 POST 绝不盲目重发，响应体半截断流必抛 `ECONNRESET`）；`trade_plan(status)` 遇瞬时网络抖动单次重读自愈（限流或权限错误不重试）。
- **私有流保活、分级巡检与按需 OI 扫描**：实盘私有流新增 WS Ping/Pong 保活与秒级退避重连，断流期间有在途交易职责时 15 秒兜底巡检、完全空仓无挂单时降频至 60 秒；常驻 OI 轮询仅扫描高优关注集合，查询 `oiChange` 异动榜时按需激活 15 分钟全市场扫描并自动收敛。
- **多会话协同、限流冷却与请求遥测**：跨会话只读查询（`status / audit / list / get / dry_run`）不篡改值班唤醒会话；现货、U 本位、币本位 MCP 与公开行情独立冷却熔断，每分钟脱敏汇总本地 `request-stats.jsonl`。

```sh
npm ci
node --import tsx scripts/rate-regression.mjs  # 本地模拟请求量回归，不连接交易所
npm run check        # 依次执行 TypeScript 类型检查、离线单测、前后台构建与隔离环境冒烟测试
npm run pack:plugin  # 完整检查并在 dist/ 下生成离线安装包 dsh-crypto-assistant-3.3.7.tgz
# 退出 DeepSeek Harness 后安装本地构建
dsh plugin --profile desktop add "$PWD/dist/dsh-crypto-assistant-3.3.7.tgz" --offline --ignore-scripts
```

如已安装 Playwright，可用 `node scripts/check-hook-panel.cjs` 离线检查提醒页。可选环境变量 `CHROME_BIN` 指定浏览器路径，`HOOK_PREVIEW_DIR` 指定已有截图目录。

详细测试覆盖矩阵与 56 项行为核对清单见 [VERIFICATION.md](./VERIFICATION.md)。

## 开源许可与致谢

- 本项目源码基于 [MIT License](./LICENSE) 开源。
- 构建产物中打包再分发的第三方开源组件（包括 TradingView `lightweight-charts` Apache-2.0 等）及参考实现的完整许可全文与署名声明见 [NOTICE.charts.md](./NOTICE.charts.md) 及构建生成的 `lib/third-party.txt`。
