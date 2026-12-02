# 纳指定投计算器 · Vue 版

此目录是原静态项目的独立迁移副本。公开计算器仍是 Vue 3 + Vite 静态站点。可选的「我的定投」使用 GitHub 登录、Cloudflare D1 和一个独立的定时 Worker，不需要 Zero Trust。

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

1. 在 GitHub 的 [OAuth Apps](https://github.com/settings/developers) 页面新建 OAuth App。Homepage URL 填 `https://ndx-calc-vue.pages.dev`，Authorization callback URL 填 `https://ndx-calc-vue.pages.dev/api/plans/callback`。可用自己的 HTTPS 域名替代，但须同时替换这两个地址和下面的 `PLANS_ORIGIN`。无需开启 Device Flow，也不用申请个人访问令牌。
2. 在 Cloudflare 创建 D1 数据库 `ndx-calc-plans`。复制 `wrangler.plans.example.jsonc` 到 `wrangler.plans.local.jsonc`，填入实际数据库 ID，在仓库根目录执行 `npx wrangler d1 migrations apply ndx-calc-plans --remote --config wrangler.plans.local.jsonc`。
3. 在新 Pages 项目的生产设置中将该 D1 绑定为 `PLANS_DB`，添加变量 `PLANS_ORIGIN`（如 `https://ndx-calc-vue.pages.dev`）、`GITHUB_CLIENT_ID`、`GITHUB_ALLOWED_USER_ID`（允许的 GitHub 数字账号 ID，`wick233` 为 `137083610`）。把 OAuth App 生成的 `GITHUB_CLIENT_SECRET` 添加为加密变量，不要写入 Git 或 Vue 环境变量。另加密配置 `BARK_DEVICE_KEY`（只填设备 Key）；自建 Bark 可另设 `BARK_PUSH_URL` 为 HTTPS 的 `/push` 接口。然后重新部署 Pages，建议设置 Functions 为 fail closed。已建 D1 也需执行上一步迁移以添加会话表，现有定投计划不变。
4. 用 `npx wrangler deploy --config wrangler.plans.local.jsonc` 部署独立的定时 Worker。执行 `npx wrangler secret put BARK_DEVICE_KEY --config wrangler.plans.local.jsonc` 在 Worker 里配置同一设备 Key；自建 Bark 时还需在 Worker 中设置同样的 `BARK_PUSH_URL`。无需给 Worker 分配公开路由。
5. 从正式站打开「我的定投」，点「用 GitHub 登录」，确认只有指定账号能访问计划，其他账号和预览域名均无法读取数据。退出会撤销当前会话；未主动退出的会话七天后失效。登录后先发送 Bark 测试通知，再用一个近日到期的计划验证定时推送，并确认计算器始终公开。

提醒采用北京时间，默认每月，可改每周；一个月没有指定日期时取该月末，遇休市再顺延。提醒时间不等同于美国开盘时间。通知只提醒手动买入，不连接券商。定时重试可能在推送已被接收但服务器没收到确认时重复发送；支持通知 ID 的 Bark 版本可以合并同一次提醒。不要把 Bark Key 放进 Vue 环境变量、Git 或聊天。

## 行情更新

`update_ndx.sh` 及 `.github/workflows/update-data.yml` 仍负责更新快照，输出路径改为 `public/`。启用该工作流后，API 密钥只配置到新 GitHub 仓库的 Actions Secrets，不写到前端或 Pages 环境。更新提交推到 Pages 跟踪的分支后，由 Git 集成重新构建发布。更多旧版更新背景见 `README.legacy.md`，其中的文件路径和部署步骤不适用于 Vue 版。
