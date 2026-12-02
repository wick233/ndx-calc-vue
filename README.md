# 纳指定投计算器 · Vue 版

此目录是原静态项目的独立迁移副本。Vue 3 + Vite 构建为静态站点，不需要 Worker、数据库或常驻后端。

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

先用 `pages.dev` 地址确认回测、图表与分享链接都可用。手动上传时也只上传 `dist/`，不要上传源代码或配置文件。

## 行情更新

`update_ndx.sh` 及 `.github/workflows/update-data.yml` 仍负责更新快照，输出路径改为 `public/`。启用该工作流后，API 密钥只配置到新 GitHub 仓库的 Actions Secrets，不写到前端或 Pages 环境。更新提交推到 Pages 跟踪的分支后，由 Git 集成重新构建发布。更多旧版更新背景见 `README.legacy.md`，其中的文件路径和部署步骤不适用于 Vue 版。
