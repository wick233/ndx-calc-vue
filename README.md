# 纳指定投计算器 · Vue 版

此目录是原静态项目的独立迁移副本。公开计算器仍是 Vue 3 + Vite 静态站点。可选的「我的定投」需要 Cloudflare Access、D1 和一个独立的定时 Worker。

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

- `src/App.vue` 和 `src/components/`：页面与界面组件。
- `src/calculator.js`：仍在使用的旧交互控制器，以及预测与 SVG 图表逻辑。
- `src/core/`：可独立测试的历史回测、组合及日期计算。
- `src/data/fallback.js`：纳指与标普回测备用快照。
- `public/*-data.js`：纳指、标普、QQQ 和汇率快照，构建时原样复制到 `dist/`。

## Cloudflare Pages

创建新的 Pages 项目，接入 Vue 副本所在的 Git 仓库，不绑定现有站点的域名。

| 设置 | 值 |
| --- | --- |
| 框架预设 | Vue |
| 根目录 | Vue 项目的仓库根目录 |
| 构建命令 | `npm run build` |
| 构建输出目录 | `dist` |
| 构建环境变量 | `NODE_VERSION=24` |

先用 `pages.dev` 地址确认回测、图表与分享链接都可用。控制台拖放 `dist/` 仅部署静态计算器；要启用定投接口，使用 Git 集成构建根目录的 `functions/`，不要把源代码或配置作为静态文件上传。

## 开通「我的定投」

1. 为新 Pages 项目绑定自己的 HTTPS 域名，不用旧站域名。在 Zero Trust / Access 创建 Self-hosted 应用，用同一个应用保护该域名的 `/plans`、`/plans/*`、`/api/plans` 和 `/api/plans/*`，登录方式可用邮箱一次性 PIN，只允许自己的邮箱，不开启 Bypass。保留根路径公开。后端还会独立验证 Access JWT 和邮箱，`pages.dev` 及预览地址不能访问计划数据。
2. 在 Cloudflare 创建 D1 数据库 `ndx-calc-plans`。复制 `wrangler.plans.example.jsonc` 到 `wrangler.plans.local.jsonc`，填入实际数据库 ID，在仓库根目录执行 `npx wrangler d1 migrations apply ndx-calc-plans --remote --config wrangler.plans.local.jsonc`。
3. 在新 Pages 项目的生产设置中将该 D1 绑定为 `PLANS_DB`，设置变量 `PLANS_ORIGIN`（例如 `https://calc.example.com`）、`ACCESS_TEAM_DOMAIN`（例如 `team.cloudflareaccess.com`，不带协议）、`ACCESS_AUD`（应用的 AUD）、`ACCESS_EMAIL`（允许的邮箱）。添加加密变量 `BARK_DEVICE_KEY`（只填 App 推送地址中的设备 Key，不是完整地址）；自建 Bark 可另设 `BARK_PUSH_URL` 为 HTTPS 的 `/push` 接口。然后重新部署 Pages，建议设置 Functions 为 fail closed。
4. 用 `npx wrangler deploy --config wrangler.plans.local.jsonc` 部署独立的定时 Worker。执行 `npx wrangler secret put BARK_DEVICE_KEY --config wrangler.plans.local.jsonc` 在 Worker 里配置同一设备 Key；自建 Bark 时还需在 Worker 中设置同样的 `BARK_PUSH_URL`。无需给 Worker 分配公开路由。
5. 从自定义域名打开「我的定投」，确认 Access 只能由允许的邮箱登录。先点「发送测试通知」确认手机收到，再创建一个近日到期的计划验证定时推送；退出登录后确认 API 拒绝访问，并检查计算器仍可公开访问。

提醒采用北京时间，默认每月，可改每周；一个月没有指定日期时取该月末，遇休市再顺延。提醒时间不等同于美国开盘时间。通知只提醒手动买入，不连接券商。定时重试可能在推送已被接收但服务器没收到确认时重复发送；支持通知 ID 的 Bark 版本可以合并同一次提醒。不要把 Bark Key 放进 Vue 环境变量、Git 或聊天。

## 行情更新

`update_ndx.sh` 及 `.github/workflows/update-data.yml` 仍负责更新快照，输出路径改为 `public/`。启用该工作流后，API 密钥只配置到新 GitHub 仓库的 Actions Secrets，不写到前端或 Pages 环境。更新提交推到 Pages 跟踪的分支后，由 Git 集成重新构建发布。更多旧版更新背景见 `README.legacy.md`，其中的文件路径和部署步骤不适用于 Vue 版。
