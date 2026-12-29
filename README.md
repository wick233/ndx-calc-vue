# 纳指定投计算器 · Vue 版

此目录是原静态项目的独立迁移副本。公开计算器仍是 Vue 3 + Vite 静态站点，支持 PWA 添加到手机主屏幕及离线计算。可选的「我的定投」使用 GitHub 登录、Cloudflare D1 和一个独立的定时 Worker，不需要 Zero Trust。

## 本地运行

建议使用 Node.js 24。

```sh
npm ci
npm run dev
```

生产构建与验证：

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
npm run preview
```

## 代码结构

- `src/App.vue` 和 `src/components/`：页面与界面组件（计算器、公开行情、Top100、定投频率对比、定投提醒；五页共享顶栏导航与深浅色主题切换）。
- `src/components/QuoteChart.vue` 与 `src/components/IndexChart.vue`：分别为多曲线/收盘走势图组件，以及支持 K 线、收盘线和 MA20/50/200 均线叠加的指数走势图组件。
- `src/calculator.js`：仍在使用的旧交互控制器，以及预测、回撤加仓对照与 SVG 图表逻辑。
- `src/core/`：可独立测试的历史回测、组合、日期、频率对比、指数图表解析与均线计算、个股风险指标及主题切换模块。
- `src/data/fallback.js`：纳指与标普回测备用快照。
- `public/*-data.js`、`public/manifest.webmanifest`、`public/sw.js`：纳指、标普、QQQ 和汇率快照，以及 PWA 清单与离线缓存脚本（仅缓存静态资源与历史快照，不缓存 `/api/*`）。
- `server/` 与 `migrations/`：定投计划鉴权与接口、国内基金净值自动补录、行情涨跌与回撤加仓提醒、Bark / Webhook 通知、定时 Worker 及 Top100 行情代理；D1 迁移位于 `migrations/`（`0001`–`0009`）和 `migrations/top100/`。

## 换设备：持仓快照与个人备份

1. 在旧设备登录 `/plans`，从「个人完整备份」下载 JSON 或 CSV。文件包含财务数据，未加密，请勿公开分享。CSV 是应用专用的分区格式，不是任意电子表格导入。
2. 在新设备登录同一账户，选择文件查看恢复预览，再确认追加。云端记录按 ID 或自选代码去重，不覆盖现有记录；已有计算器配置保留。退出预览不会写入数据。
3. `/goal` 的月度实盘快照只存在浏览器里。恢复会保留原计划基线，同一基线只补缺失月份，已有月份不覆盖；基线不同会在预览中提示跳过。不含快照的旧文件仍可用。换设备后可到 `/goal` 展开逐月记录核对。

导入上限为 8 MiB；本地快照和计算器参数不上传。云端记录验证依赖原账号和备份签名密钥；轮换 `PLANS_BACKUP_SECRET`（未设置时使用 `GITHUB_CLIENT_SECRET`）前，应安排好旧备份的可恢复性。这不是数据库全量回滚机制。

## 定投频率对比（`/qqq-frequency`）

首页计算器支持按月、按周或按交易日输入每次定投金额。每周按一年 52 周、每日按一年 252 个交易日折算，预测和历史回测统一使用等效月投入。切换频率时会自动换算金额并保留到分，分段金额仍按月填写；也可一键按当前参数带入 `/plans` 创建定投提醒。首页历史回测除止盈对照外，还支持「回撤加仓对照」。

在顶栏、行情页或 Top100 个股详情页进入 `/qqq-frequency`（支持 URL 参数 `?symbol=AAPL` 切换任意美股/ETF 并保留刷新状态），选择快捷区间（**本月、近 3 月、近半年、近 1 年、近 3 年、近 5 年**）或自定义起止月份与每月美元预算，比较每个交易日、每周首个交易日与每月首个交易日买入的平均成本、期末市值、盈亏与多曲线走势图，并可一键带入 `/plans` 设为定投提醒。各方案在每月首个交易日收到同一笔预算，再按该月买入次数均分，跨月的一周只买一次。

页面复用 Top100 行情接口获取 Yahoo Finance 最近五年的日线收盘价，默认展示全部可用近 5 年完整月份；点击「本月」或将结束月份选到当月时，按截至最新可用交易日的已发生买入日均分本月预算。回测按收盘价成交并允许碎股，按结束区间最后一个交易日的收盘价估值。分红、交易费用、税、汇率和闲置现金利息均未计入。

## AI 一键部署提示词

如果你使用 Claude Code、Cursor、Codex 等 AI 编程助手，先在本地配好 Cloudflare API Token（推荐，可全自动完成建库、绑定、变量和部署），再把下面的提示词整段复制发给 AI 即可。

### 前置准备：获取并配置 Cloudflare API Token

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)，右上角头像进入 **My Profile → API Tokens → Create Token → Create Custom Token**。
2. 在 **Permissions** 中按最小权限添加：
   - `Account` → `Cloudflare Pages` → `Edit`
   - `Account` → `D1` → `Edit`
   - `Account` → `Workers Scripts` → `Edit`
   - `Account` → `Account Settings` → `Read`
   - （可选，如需让 AI 自动绑定自定义域名和 DNS 解析）`Zone` → `DNS` → `Edit`
3. 在 **Account Resources** 选择你的账号（勾选了 DNS 权限时在 **Zone Resources** 选择对应域名），点击创建并复制生成的 Token。
4. 在 Cloudflare 控制台 **Workers & Pages** 右侧栏复制你的 **Account ID**（也可配置 Token 后通过 `npx wrangler whoami` 查看）。
5. 在当前终端会话导出环境变量并验证（**不要把 Token 写入仓库文件或提交到 Git**）：

```sh
export CLOUDFLARE_API_TOKEN="你的_API_Token"
export CLOUDFLARE_ACCOUNT_ID="你的_Account_ID"
npx wrangler whoami
```

> 不使用 API Token 时，也可运行 `npx wrangler login --device` 登录，但 Pages 项目的 D1 绑定与环境变量需在 Cloudflare 控制台手动填写。

### 复制以下提示词发给 AI

```text
请帮我把当前仓库部署（或升级）到 Cloudflare。请严格按照仓库 README.md 的架构和安全规范执行：严禁把任何密钥（CLOUDFLARE_API_TOKEN、GITHUB_CLIENT_SECRET、BARK_DEVICE_KEY、WEBHOOK_URL）或本地配置文件（wrangler.*.local.jsonc）写入前端代码、打印明文到日志或提交到 Git。

请按以下步骤推进：

1. 检查本地环境、构建与 Cloudflare 凭据
   - 确认 Node.js（推荐 24）、依赖安装、运行 `npm test` 和 `npm run build` 均通过。
   - 检查环境变量 `CLOUDFLARE_API_TOKEN`（和可选 `CLOUDFLARE_ACCOUNT_ID`）是否已设置，并运行 `npx wrangler whoami` 验证账号与 Account ID。
   - 如均未配置，提示我按 README 的步骤导出 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` 或执行 `npx wrangler login --device`，等我完成后继续。

2. 一次性向我确认部署所需信息（若为已有环境升级，先检查现有配置再只问缺失项）
   - 本次是「首次全新部署」还是「已有线上环境升级」？Cloudflare Pages 项目名称是什么？
   - 正式访问域名（自定义域名如 https://example.com，或 pages.dev 域名，不带路径后缀）。
   - 是否启用「我的定投」（/plans）：如需启用，请向我索取 GitHub OAuth App 的 Client ID、Client Secret 以及允许登录的纯数字 GitHub User ID（并提醒我在 GitHub OAuth App 把 Homepage URL 填为正式域名、Authorization callback URL 填为 `<正式域名>/api/plans/callback`）。
   - 是否配置通知渠道：Bark 设备 Key（`BARK_DEVICE_KEY`）、可选自建 Bark 地址（`BARK_PUSH_URL`）和/或飞书/钉钉/自定义 Webhook 地址（`WEBHOOK_URL`）。
   - 是否启用 Top100 行情 D1 缓存（`TOP100_DB`）。

3. 初始化并迁移两个独立的 D1 数据库（严禁混用同一个库）
   - 定投库 `ndx-calc-plans`：查询已有 D1，不存在则 `npx wrangler d1 create ndx-calc-plans` 创建；基于 `wrangler.plans.example.jsonc` 生成本地 `wrangler.plans.local.jsonc`（填入实际 database_id），执行远程迁移：
     `npx wrangler d1 migrations apply ndx-calc-plans --remote --config wrangler.plans.local.jsonc`
     确保 `migrations/0001_plans.sql` 至 `0009_plan_portfolio.sql` 全部应用。
   - Top100 缓存库 `ndx-calc-top100-cache`（如启用）：查询或创建独立 D1 数据库，基于 `wrangler.top100.example.jsonc` 生成本地 `wrangler.top100.local.jsonc`，执行：
     `npx wrangler d1 execute ndx-calc-top100-cache --remote --file migrations/top100/0001_cache.sql --config wrangler.top100.local.jsonc`

4. 自动配置并部署 Cloudflare Pages 与定时提醒 Worker
   - 若存在 `CLOUDFLARE_API_TOKEN`：
     - 不存在项目时先创建 Pages 项目（生产分支 `main`）；
     - 调用 Cloudflare REST API（`PATCH https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/<project>`）自动配置 Production 环境的 D1 绑定（`PLANS_DB` -> `ndx-calc-plans`、`TOP100_DB` -> `ndx-calc-top100-cache`）、普通变量（`PLANS_ORIGIN`、`GITHUB_CLIENT_ID`、`GITHUB_ALLOWED_USER_ID`、`BARK_PUSH_URL`）与 Secret（`GITHUB_CLIENT_SECRET`、`BARK_DEVICE_KEY`、`WEBHOOK_URL`），以及构建设置（`npm run build` / `dist` / `NODE_VERSION=24`）；
     - 若提供了自定义域名且当前 Token 具备对应 Zone 权限，顺便绑定 Pages Custom Domain 及对应 DNS CNAME 记录；
     - 执行 `npx wrangler pages deploy dist --project-name <project>` 发布前端与 `functions/`（若我使用 Git 集成自动构建，则提醒推送到 `main` 分支触发正式部署）。
   - 若未使用 `CLOUDFLARE_API_TOKEN`（仅 `wrangler login`）：列出清晰的 Pages 绑定与变量清单，待我在控制台配置并重新部署后继续验收。
   - 如启用定投提醒或国内基金后台自动补录净值，部署独立定时 Worker：
     `npx wrangler deploy --config wrangler.plans.local.jsonc --keep-vars`
     并通过 `npx wrangler secret put ... --config wrangler.plans.local.jsonc`（使用 stdin 传入，避免在命令参数中暴露明文）将 `BARK_DEVICE_KEY` / `WEBHOOK_URL` 同步写入 Worker。

5. 线上自动验收与安全复核
   - 请求正式域名验证以下状态：
     - `/` 返回 200
     - `/manifest.webmanifest` 和 `/sw.js` 返回 200
     - `/api/plans` 未登录时返回 401（fail closed）
     - `/api/top100/indices` 和 `/api/top100/stock/QQQ?range=5y&interval=1d` 返回 200
   - 运行 `git status` 确认没有未忽略的密钥文件或本地配置文件会被误提交，最后给我一份简洁的部署结果清单和待手工完成项（如有，例如 GitHub OAuth App 回调地址核对或 Pages 连接 Git 仓库自动构建）。
```

## Cloudflare Pages

创建新的 Pages 项目，接入 Vue 副本所在的 Git 仓库，不绑定现有站点的域名。

| 设置 | 值 |
| --- | --- |
| 框架预设 | Vue |
| 根目录 | Vue 项目的仓库根目录 |
| 构建命令 | `npm run build` |
| 构建输出目录 | `dist` |
| 构建环境变量 | `NODE_VERSION=24` |

从 Workers & Pages 的创建页选择 **Looking to deploy Pages? → Get started**，再连接 Git 仓库并选择生产分支 `main`。Pages 只需填写上表的构建设置。如果界面要求填写 Deploy command，返回 Pages 创建入口。

先用 `pages.dev` 地址确认回测、图表与分享链接都可用。如果使用自定义域名，在该 Pages 项目的 **Custom domains** 中添加并确认状态为 **Active**。控制台拖放 `dist/` 仅部署静态计算器；要启用定投接口，使用 Git 集成构建根目录的 `functions/`，不要把源代码或配置作为静态文件上传。

## 开通「我的定投」

使用 GitHub OAuth 登录即可跳过 Cloudflare Zero Trust 的开通流程。

1. 在 GitHub 的 [OAuth Apps](https://github.com/settings/developers) 页面新建 OAuth App。以 `https://q.131133.xyz` 为例，Homepage URL 填该地址，Authorization callback URL 填 `https://q.131133.xyz/api/plans/callback`。也可以使用项目的 `pages.dev` 域名，确保这两个地址和 `PLANS_ORIGIN` 使用同一个正式域名。GitHub OAuth App 无需开启 Device Flow，也不用申请个人访问令牌。
2. 在 Cloudflare 创建 D1 数据库 `ndx-calc-plans`，Location 可选 **Automatic**。复制 `wrangler.plans.example.jsonc` 到 `wrangler.plans.local.jsonc`，填入实际数据库 ID。该本地文件已被 Git 忽略。在仓库根目录执行 `npx wrangler d1 migrations apply ndx-calc-plans --remote --config wrangler.plans.local.jsonc`，确认 `0001_plans.sql` 至 `0011_goal_extra_capital.sql` 都已应用（依次对应计划表、登录会话、打卡记录、单价/份额、Top100 云端自选表、国内基金待补录净值日、卖出方向与回撤加仓配置、推送附带涨跌开关、单条组合计划配置、退休目标配置表、额外本金/计划加仓字段）。已有数据库升级时也需执行该命令应用新增迁移。
3. 在 Pages 项目 **Settings → Production → Bindings** 添加 D1 database，绑定名为 `PLANS_DB`，数据库选 `ndx-calc-plans`。在同一个 **Production** 环境的 **Variables and Secrets** 添加 `PLANS_ORIGIN`（例如 `https://q.131133.xyz`，不带 `/plans`）、`GITHUB_CLIENT_ID`、`GITHUB_ALLOWED_USER_ID`（如 `wick233` 的 `137083610`，只填数字），以及类型为 **Secret** 的 `GITHUB_CLIENT_SECRET`。保存后在 **Deployments** 对最新的 **Production / main** 部署选择 **Retry deployment**，等新部署成功。建议将 Functions 配置为 fail closed。
4. 用未登录窗口打开正式域名的 `/api/plans`，预期返回 HTTP `401` 和「请先登录」。再访问 `/plans`，点击「用 GitHub 登录」，确认指定账号可以访问计划，其他账号和预览域名无法读取数据。退出会撤销当前会话，未主动退出的会话七天后失效。

登录后可使用以下功能：

- **计划管理与总览**：新建、查看、编辑、暂停、恢复和删除计划；支持「单只标的」与「组合计划（多只标的按比例 + 现金留存）」两种模式（组合在列表、定时推送和调额/停用时作为单一整体管理，从计算器「组合」模式带入时自动保留 60/30/10 等权重配置）；支持「每月 / 每周 / 每个交易日」三种频率（新建和编辑时切换频率均按 `12 / 52 / 252` 等比换算金额）；可选开启「推送附带最新交易日涨跌（含日期）」与「回撤加仓提示」（距近 1 年高点回撤达设定阈值时按倍数提示加仓）；顶部汇总启用计划数、按币种折算的等效月定投预算与累计实投。
- **实盘打卡账本**：记录每次实际买入或卖出金额、可选成交单价/净值（美股/ETF 可一键拉取最新收盘价，国内 6 位基金代码可通过鉴权代理拉取东方财富最新单位净值）与备注；组合计划支持「按组合比例一键买入全部股票」或「单只标的买卖」打卡；按 SQL 全量聚合计算各标的持仓均价、累计份额、已实现盈亏、估算市值与浮动盈亏，并支持按计划筛选、分页加载、手动补录/修改净值以及 CSV 批量导入与导出。
- **国内场外基金 15:00 截点与自动补录净值**：6 位国内基金打卡时可选择「15:00 前买入（按当日净值）」或「15:00 后买入（顺延次交易日净值）」；当天净值尚未公布时直接留空单价提交，系统会记录预计确认净值日，在东方财富公布对应（或节假日顺延后的首个）交易日确认净值后，通过打开页面自动检查、定时 Worker 每 30 分钟后台巡检或手动点击「检查待补录净值」自动补全单价与份额。

### 部署排错

| 现象 | 检查及处理 |
| --- | --- |
| `Could not read file` / `ENOENT` | 在仓库根目录检查配置文件名。`--config` 必须指向实际存在的文件，示例命令使用 `wrangler.plans.local.jsonc`。 |
| `Timed out waiting for authorization code` | SSH 环境用 `npx wrangler login --device` 避开本地回调。在浏览器完成授权后运行 `npx wrangler whoami`，确认 Cloudflare 账号，再重跑迁移。 |
| `Another variable with this name already exists in this worker.` | 检查 Production 的 Bindings 和 Variables and Secrets。若已有 `PLANS_DB` 且类型是 D1、数据库正确，保留即可。若同名项是文本变量，移除误建的变量，再添加 D1 绑定。 |
| `/plans` 或 `/api/plans` 返回计算器首页 | 检查使用的域名是否绑定到 Vue 版 Pages 项目，并确认该部署包含 `functions/`。先用项目的 `pages.dev` 地址请求 `/api/plans` 对照。新版接口返回 JSON。 |
| `/api/plans` 返回 `503`「定投服务尚未配置」 | 检查生产环境的 D1 绑定和四项 GitHub 登录变量。设置已保存也要触发新的 **Production** 部署。先看到 `401`，再刷新 `/plans` 检查登录按钮。 |
| `/api/plans` 返回 `403`「请使用定投服务的正式域名」 | 从 `PLANS_ORIGIN` 对应的域名访问。切换正式域名时同步更新 OAuth App 的 Homepage URL、回调地址和 `PLANS_ORIGIN`，然后重新部署。 |

### 配置 Bark / Webhook 通知

同一组配置要填到 Pages 项目和独立的定时 Worker 中。Bark 与 Webhook 可任选其一或同时启用；官方 Bark 默认使用 `https://api.day.app/push`。

| 配置项 | 类型 | 值 |
| --- | --- | --- |
| `BARK_DEVICE_KEY` | Secret | Bark App 当前服务器对应的设备 Key，只填 Key 本身。 |
| `BARK_PUSH_URL` | 普通变量 | 自建 Bark 填 Cloudflare 可直接访问的 HTTPS `/push` 接口，例如 `https://bark.example.com/push`。地址不带设备 Key 或查询参数，接口不应重定向。官方服务可留空。 |
| `WEBHOOK_URL` | Secret | 飞书、钉钉或自定义 HTTPS Webhook 回调地址（不带内嵌凭据、不重定向），以 JSON 发送标题与正文文本。 |

1. **测试通知**。在 Pages 项目 **Settings → Production → Variables and Secrets** 保存配置并重新部署。登录 `/plans` 后点「发送测试通知」（或「发送 Bark 测试通知」），检查手机或群机器人是否收到。
2. **到点提醒与后台净值补录**。在仓库根目录执行 `npx wrangler deploy --config wrangler.plans.local.jsonc --keep-vars`，单独部署 `ndx-calc-reminders`。配置文件绑定同一个 D1，并自动添加每分钟执行的 Cron Trigger（`* * * * *`）。Worker 无需公开路由；除到点推送外，还会每 30 分钟自动巡检并补录已公布净值的国内基金待确认打卡记录。
3. 在 `ndx-calc-reminders` 的 **Settings → Variables and Secrets** 添加上表中的 Bark / Webhook 配置。也可以用 `npx wrangler secret put BARK_DEVICE_KEY --config wrangler.plans.local.jsonc` 或 `WEBHOOK_URL` 交互式录入。自建 Bark 的 URL 若存于控制台，后续用 `--keep-vars` 部署可保留该变量。
4. 在 Worker 的 **Settings → Triggers** 确认每分钟触发一次。新建一条短期内到期的计划，以下次提醒时间为准，验证收到推送并刷新计划确认下次提醒已更新。

提醒采用北京时间，支持每月、每周和每个交易日；一个月没有指定日期时取该月末，遇周末或美股休市日自动顺延。到点推送默认附带标的最新交易日（或净值日）涨跌幅与参考价/净值（附具体日期避免时区/净值滞后歧义；单轮 Cron 按代码去重缓存，拉取异常时自动降级为常规文案不阻塞发送），如不希望受日常波动干扰可在计划表单取消勾选「推送附带最新交易日涨跌（含日期）」。提醒时间不等同于美国开盘时间。通知只提醒手动买入，不连接券商。定时重试可能在推送已被接收但服务器没收到确认时重复发送；支持通知 ID 的 Bark 版本可以合并同一次提醒。不要把 Bark Key 或 Webhook URL 放进 Vue 环境变量、Git 或聊天。

## 退休目标与收益追踪

访问 `/goal` 可以单独查看收益进度以及距离退休目标（如「每月收益达到 ¥3,000」）的差距，支持未登录本地测算与登录后关联实盘多端同步：

- **双模式运行**：未登录时自动进入「本地测算模式」，可手动填当前本金与月定投，配置保存在本机 `localStorage`；登录「我的定投」后自动拉取 `/api/plans` 的实盘持仓、最新行情与启用计划的等效月投，并通过 `GET/PUT /api/plans/goal` 与 `PLANS_DB` 的 `goal_settings` 表多端同步（迁移 `0010_goal_settings.sql` 与 `0011_goal_extra_capital.sql`；未迁移时自动降级本地保存）。
- **核心口径与进度**：按「目标总资产 = 目标每月收益 × 12 ÷ 安全提取率（SWR，默认 4%）」反算目标本金（例如 ¥3,000/月 @ 4% → ¥90 万），同时展示**可持续月收益**（`当前总资产 × 提取率 ÷ 12`）、距目标月收益/本金差额、按当前定投的**预计达标时间**、期望年限内达标所需月定投以及资产增长与目标本金线图表。
- **额外本金 / 计划加仓**：无论是否登录都支持填写「额外本金 / 计划加仓（元）」（含 `+3万 / +5万 / +10万` 快捷预设），用于叠加场外已有本金或试算近期一次性/分批加仓后的达标时间，**不影响实盘收益统计与配比偏离**。
- **实盘收益与纳指/标普配比**：登录后额外展示当月估算盈亏、历史月均盈亏、累计总盈亏、实盘年化（XIRR）、近 12 个月盈亏柱状图（叠加目标虚线），以及纳指 100 / 标普 500 实际占比与目标配比偏离和再平衡提示。

## 公开行情

访问 `/market` 可以查看纳指/标普指数整体走势以及搜索常见标的公开行情：

- **指数整体行情（纳指 100 & 标普 500）**：页面顶部直接展示纳指 100（`^NDX`）、标普 500（`^GSPC`）整体走势及**双指数归一化涨跌幅对比 (%)**，通过 `/api/top100/index-history/{ndx100|sp500}` 获取日/周/月 OHLCV 行情（离线或接口不可用时自动降级为本地月度收盘快照 `NDX_DATA` / `SPX_DATA`）。支持 K 线 / 收盘线切换、MA20 / MA50 / MA200 均线叠加、`1月 ~ 全部` 时间区间切换，并实时展示最新点位、当日涨跌、区间表现、距高点回撤与区间最大回撤；也可一键加载对应 ETF（`NASDAQ:QQQ` / `AMEX:SPY`）的 TradingView 交互图表或跳转成分股排行。

- 已收录的标的可直接输入代码或名称，例如 `QQQ`、`标普 500`、`021000`、`016452` 和 `513650`。
- 场内股票、ETF 和指数可输入带交易所的代码，例如 `NASDAQ:AAPL` 或 `SSE:513650`，然后点击「加载公开行情」。图表内也支持按名称或代码继续搜索和切换标的。
- 场外基金可输入六位基金代码，例如 `110022`，通过「查看净值」打开天天基金详情；按名称查找使用天天基金搜索页。
- QQQ 使用项目维护的月度快照；南方场外基金展示官方季报披露的季末单位净值；场内成交价使用 TradingView 公开图表。三者的频率、价格口径和数据来源不同，不能混作同一种实时净值。
- 站内图表按屏幕宽度选择横轴日期刻度，纵轴标注单位并显示网格线。QQQ 按月显示美元收盘价或含分红复权价，日期格式为 `YYYY-MM`。`021000` 和 `016452` 标出各季末的人民币净值，交互读数显示完整日期和四位小数。
- 鼠标悬停或手机点按图表可查看对应日期和数值。键盘聚焦图表后，左右方向键切换数据点，Home 和 End 跳到首尾。
- 行情页的搜索结果不是全量基金目录。未收录的场内标的可通过 TradingView 图表搜索，场外基金可通过天天基金入口查询。公开行情的及时性、覆盖范围和可用性以数据提供方为准。

参考项目 `real-time-fund` 使用东方财富接口直接拉取基金目录、净值和估值。本项目不把该项目代码或东方财富数据复制进前端，而是使用公开链接和 TradingView 嵌入，避免把第三方接口密钥、跨域 JSONP 或未经授权的数据快照部署到站点。

## Top100 公司行情

访问 `/top100` 查看 Top100、标普 500、纳指 100 公司列表、个股历史走势、涨跌榜、多股对比、自选股和公司简介（支持 `?index=sp500|ndx100` 直达对应指数成分，并可一键跳转 `/market?index=...` 查看指数整体图表）。涨跌榜支持 `当日 / 近5日 / 1月 / 3月 / 6月 / 1年` 区间切换，其中「当日」（`1d`）优先调用腾讯批量美股行情并在缺失时回退到 Yahoo 日线，逢周末或美股节假日自动取最近一个交易日数据并展示具体交易日期。Top100 API 使用独立 `/api/top100/*` 前缀，和 `/api/plans/*` 分离。顶部可在计算器、定投提醒、退休目标、行情搜索和频率对比间切换。

个股详情基于所选区间日线展示区间表现、市值、区间最高/最低价、距区间高点回撤、区间最大回撤与年化波动率，并支持一键跳转「测该股定投频率」（`/qqq-frequency?symbol=XXX`）或「设为定投提醒」（`/plans?symbol=XXX`）。个股走势图的纵轴显示美元收盘价，横轴根据屏幕宽度显示多个交易日刻度，支持鼠标、触屏和键盘查看读数。多股对比使用同一条百分比纵轴，标出 0% 参考线，以各股在所选区间内的首个可用收盘价为基准，并在图表下方列出各股区间涨跌、距高点回撤、最大回撤与年化波动率对照表。

自选股默认保存在本机 `localStorage`，支持「仅看自选」筛选和一键对比自选股；已登录「我的定投」的用户可在左侧栏点击「云同步」，将自选股双向合并并持久化到 `PLANS_DB` 的 `top100_watchlist` 表中，实现跨设备同步（未主动开启云同步时不会发起 `/api/plans/*` 请求）。

此模块整合自同一维护者的 [Top100-cloudflare](https://github.com/wick233/Top100-cloudflare)（集成时本地检查的提交 `903d226e73f79bc2c6de3c5805ee85269cf51ef1`）；具体功能和上游数据依赖以该仓库说明为准。

Top100 的 D1 仅保存短期行情缓存，不存储定投数据；它必须和 `PLANS_DB` 使用不同的 Cloudflare D1 数据库。首次接入时，在 Cloudflare 创建 `ndx-calc-top100-cache`，将 `wrangler.top100.example.jsonc` 复制为被 Git 忽略的 `wrangler.top100.local.jsonc`，填入新数据库 ID，并将 `migrations/top100/0001_cache.sql` 单独应用到该数据库：

```sh
npx wrangler d1 execute ndx-calc-top100-cache --remote --file migrations/top100/0001_cache.sql --config wrangler.top100.local.jsonc
```

在 Pages 项目 Production bindings 中把该数据库绑定为 `TOP100_DB`，重新部署后检查 `/api/top100/indices` 和 `/api/top100/stocks?index=top100`。不绑定 D1 时，内置 Top100 名单仍可返回，但股票历史和公司资料接口需要检查运行日志及上游 Yahoo 可用性。不要把定投数据库绑定到 `TOP100_DB`。

`update_ndx.sh` 及 `.github/workflows/update-data.yml` 仍负责更新快照，输出路径改为 `public/`。启用该工作流后，API 密钥只配置到新 GitHub 仓库的 Actions Secrets，不写到前端或 Pages 环境。更新提交推到 Pages 跟踪的分支后，由 Git 集成重新构建发布。更多旧版更新背景见 `README.legacy.md`，其中的文件路径和部署步骤不适用于 Vue 版。

工作流每天北京时间 07:00 定时触发，也可在 GitHub Actions 中选择 **Run workflow** 手动验证。

| Actions Secret | 数据服务 |
| --- | --- |
| `NDX_FRED_KEY` | FRED |
| `NDX_12D9_KEY` | Twelve Data |
| `NDX_AV_KEY` | Alpha Vantage |
| `NDX_TI_KEY` | Tiingo |

已保存的 Actions Secret 无法查看原值。没有备份时，可到对应服务申请新 Key 并填入新仓库，避免撤销旧站仍在使用的 Key。如果日志出现 HTTP `400` 或 `429`，结合对应数据源和备用源日志判断。工作流成功可能只更新了一部分数据。逐项看纳指、标普、QQQ 和汇率的更新日志与快照截止月份，再核对数据提交是否已由 Pages 部署。
