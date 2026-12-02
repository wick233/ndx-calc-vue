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

从 Workers & Pages 的创建页选择 **Looking to deploy Pages? → Get started**，再连接 Git 仓库并选择生产分支 `main`。Pages 只需填写上表的构建设置。如果界面要求填写 Deploy command，返回 Pages 创建入口。

先用 `pages.dev` 地址确认回测、图表与分享链接都可用。如果使用自定义域名，在该 Pages 项目的 **Custom domains** 中添加并确认状态为 **Active**。控制台拖放 `dist/` 仅部署静态计算器；要启用定投接口，使用 Git 集成构建根目录的 `functions/`，不要把源代码或配置作为静态文件上传。

## 开通「我的定投」

使用 GitHub OAuth 登录即可跳过 Cloudflare Zero Trust 的开通流程。

1. 在 GitHub 的 [OAuth Apps](https://github.com/settings/developers) 页面新建 OAuth App。以 `https://q.131133.xyz` 为例，Homepage URL 填该地址，Authorization callback URL 填 `https://q.131133.xyz/api/plans/callback`。也可以使用项目的 `pages.dev` 域名，确保这两个地址和 `PLANS_ORIGIN` 使用同一个正式域名。GitHub OAuth App 无需开启 Device Flow，也不用申请个人访问令牌。
2. 在 Cloudflare 创建 D1 数据库 `ndx-calc-plans`，Location 可选 **Automatic**。复制 `wrangler.plans.example.jsonc` 到 `wrangler.plans.local.jsonc`，填入实际数据库 ID。该本地文件已被 Git 忽略。在仓库根目录执行 `npx wrangler d1 migrations apply ndx-calc-plans --remote --config wrangler.plans.local.jsonc`，确认 `0001_plans.sql` 和 `0002_plans_sessions.sql` 都已应用。已有数据库也需应用尚未执行的迁移。
3. 在 Pages 项目 **Settings → Production → Bindings** 添加 D1 database，绑定名为 `PLANS_DB`，数据库选 `ndx-calc-plans`。在同一个 **Production** 环境的 **Variables and Secrets** 添加 `PLANS_ORIGIN`（例如 `https://q.131133.xyz`，不带 `/plans`）、`GITHUB_CLIENT_ID`、`GITHUB_ALLOWED_USER_ID`（如 `wick233` 的 `137083610`，只填数字），以及类型为 **Secret** 的 `GITHUB_CLIENT_SECRET`。保存后在 **Deployments** 对最新的 **Production / main** 部署选择 **Retry deployment**，等新部署成功。建议将 Functions 配置为 fail closed。
4. 用未登录窗口打开正式域名的 `/api/plans`，预期返回 HTTP `401` 和「请先登录」。再访问 `/plans`，点击「用 GitHub 登录」，确认指定账号可以访问计划，其他账号和预览域名无法读取数据。退出会撤销当前会话，未主动退出的会话七天后失效。

登录后可以新建、查看、编辑、暂停、恢复和删除计划。暂停会保留计划供以后恢复。确认删除会永久移除该计划，取消后续提醒。

### 部署排错

| 现象 | 检查及处理 |
| --- | --- |
| `Could not read file` / `ENOENT` | 在仓库根目录检查配置文件名。`--config` 必须指向实际存在的文件，示例命令使用 `wrangler.plans.local.jsonc`。 |
| `Timed out waiting for authorization code` | SSH 环境用 `npx wrangler login --device` 避开本地回调。在浏览器完成授权后运行 `npx wrangler whoami`，确认 Cloudflare 账号，再重跑迁移。 |
| `Another variable with this name already exists in this worker.` | 检查 Production 的 Bindings 和 Variables and Secrets。若已有 `PLANS_DB` 且类型是 D1、数据库正确，保留即可。若同名项是文本变量，移除误建的变量，再添加 D1 绑定。 |
| `/plans` 或 `/api/plans` 返回计算器首页 | 检查使用的域名是否绑定到 Vue 版 Pages 项目，并确认该部署包含 `functions/`。先用项目的 `pages.dev` 地址请求 `/api/plans` 对照。新版接口返回 JSON。 |
| `/api/plans` 返回 `503`「定投服务尚未配置」 | 检查生产环境的 D1 绑定和四项 GitHub 登录变量。设置已保存也要触发新的 **Production** 部署。先看到 `401`，再刷新 `/plans` 检查登录按钮。 |
| `/api/plans` 返回 `403`「请使用定投服务的正式域名」 | 从 `PLANS_ORIGIN` 对应的域名访问。切换正式域名时同步更新 OAuth App 的 Homepage URL、回调地址和 `PLANS_ORIGIN`，然后重新部署。 |

### 配置 Bark 通知

同一组配置要填到 Pages 项目和独立的定时 Worker 中。官方 Bark 默认使用 `https://api.day.app/push`。

| 配置项 | 类型 | 值 |
| --- | --- | --- |
| `BARK_DEVICE_KEY` | Secret | Bark App 当前服务器对应的设备 Key，只填 Key 本身。 |
| `BARK_PUSH_URL` | 普通变量 | 自建 Bark 填 Cloudflare 可直接访问的 HTTPS `/push` 接口，例如 `https://bark.example.com/push`。地址不带设备 Key 或查询参数，接口不应重定向。官方服务可留空。 |

1. **测试通知**。在 Pages 项目 **Settings → Production → Variables and Secrets** 保存配置并重新部署。登录 `/plans` 后点「发送 Bark 测试通知」，检查手机是否收到。
2. **到点提醒**。在仓库根目录执行 `npx wrangler deploy --config wrangler.plans.local.jsonc --keep-vars`，单独部署 `ndx-calc-reminders`。配置文件绑定同一个 D1，并自动添加每分钟执行的 Cron Trigger（`* * * * *`）。Worker 无需公开路由。
3. 在 `ndx-calc-reminders` 的 **Settings → Variables and Secrets** 添加上表中的 Bark 配置。也可以用 `npx wrangler secret put BARK_DEVICE_KEY --config wrangler.plans.local.jsonc` 交互式录入 Key。自建 Bark 的 URL 若存于控制台，后续用 `--keep-vars` 部署可保留该变量。
4. 在 Worker 的 **Settings → Triggers** 确认每分钟触发一次。新建一条短期内到期的计划，以下次提醒时间为准，验证手机收到推送并刷新计划确认下次提醒已更新。

提醒采用北京时间，默认每月，可改每周；一个月没有指定日期时取该月末，遇休市再顺延。提醒时间不等同于美国开盘时间。通知只提醒手动买入，不连接券商。定时重试可能在推送已被接收但服务器没收到确认时重复发送；支持通知 ID 的 Bark 版本可以合并同一次提醒。不要把 Bark Key 放进 Vue 环境变量、Git 或聊天。

## 行情更新

`update_ndx.sh` 及 `.github/workflows/update-data.yml` 仍负责更新快照，输出路径改为 `public/`。启用该工作流后，API 密钥只配置到新 GitHub 仓库的 Actions Secrets，不写到前端或 Pages 环境。更新提交推到 Pages 跟踪的分支后，由 Git 集成重新构建发布。更多旧版更新背景见 `README.legacy.md`，其中的文件路径和部署步骤不适用于 Vue 版。

工作流每天北京时间 07:00 定时触发，也可在 GitHub Actions 中选择 **Run workflow** 手动验证。

| Actions Secret | 数据服务 |
| --- | --- |
| `NDX_FRED_KEY` | FRED |
| `NDX_12D9_KEY` | Twelve Data |
| `NDX_AV_KEY` | Alpha Vantage |
| `NDX_TI_KEY` | Tiingo |

已保存的 Actions Secret 无法查看原值。没有备份时，可到对应服务申请新 Key 并填入新仓库，避免撤销旧站仍在使用的 Key。如果日志出现 HTTP `400` 或 `429`，结合对应数据源和备用源日志判断。工作流成功可能只更新了一部分数据。逐项看纳指、标普、QQQ 和汇率的更新日志与快照截止月份，再核对数据提交是否已由 Pages 部署。
