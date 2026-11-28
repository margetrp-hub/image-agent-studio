# Image Agent Studio

独立 AI 图像与视频创作工作站（内置 Go 服务端与 Wails 桌面端支持），提供提示词管理、参考图生图、Mask 局部重绘、多分支历史、图库资产与任务队列。

## 30 秒快速开始

| 使用场景 | 启动方式 | 文档 |
| :--- | :--- | :--- |
| **本地极简单容器（新手推荐）** | `docker compose -f deploy/quickstart/docker-compose.go.yml --env-file deploy/quickstart/.env.quickstart up --build -d` | [3 分钟快速上手](docs/QUICKSTART.zh-CN.md) |
| **标准 Docker 生产 / 网关模式** | `cp .env.example .env && docker compose up --build -d` | [Docker 部署](docs/DOCKER.zh-CN.md) |
| **预构建轻量发布包** | 从 [Releases](https://github.com/margetrp-hub/image-agent-studio/releases) 下载 `image-agent-studio-lite-<版本>.tar.gz` | [轻量发布](docs/LITE-RELEASE.md) |
| **Windows 桌面端** | 运行打包后的桌面安装程序或 `npm run package:windows:go` / `npm run package:windows` | [Windows 桌面端](docs/WINDOWS-DESKTOP.zh-CN.md) |

- **首次使用极简引导**：打开工作站后，在引导弹窗中一键选择预设服务商（**OpenAI 官方** / **Google Gemini** / **xAI** / **NewAPI / OneAPI** / **自定义兼容接口**），填入 API Key 即可直接开始创作，并内置示例提示词胶囊可供一键体验。
- **按 Key / 账号隔离**：在 `gateway` 轻量模式下，账号、API Key 与计费保留在 Sub2API / New API；默认按 Key 隔离历史（只留在当前标签页会话），可选 `STUDIO_GATEWAY_AUTH=account` 使用网关账号保存历史。
- **在线演示**：[studio.ohlao.cfd/studio/](https://studio.ohlao.cfd/studio/) · English README: [README.md](./README.md)

## 交流与支持

欢迎加入 QQ 交流群 `260789529`，交流 AI 生图工作流、OpenAI 兼容接口、NewAPI / Sub2API 适配、Docker 部署与桌面端使用经验。

> 核心项目 **不依赖 Sub2API 或 NewAPI**，它们只是可选网关形态；工作站可直连 OpenAI 官方接口、Gemini、xAI、NewAPI 或任意 OpenAI 兼容网关。它与 Image Agent Canvas Codex 插件互相独立，不内置该插件。

## 中文搜索关键词

AI 图像工作站、AI 生图工作台、图片生成工作流、提示词工作流、参考图生图、Mask 局部重绘、OpenAI 兼容接口、NewAPI 适配、Sub2API 适配、自托管生图平台、AI 创作画布、图片历史图库、图像生成队列、视频创作工作站。

## 当前架构（v1.0.33 Go 主线 + 兼容层）

自 `v1.0.33` 起，生产服务端与桌面端已切换至 Go 核心运行时，同时保留兼容契约以支持平滑升级：

- **Go 服务端核心（`apps/server-go`）**：统一承担生产态认证、历史/资产/项目 API、SSE 任务事件推送与模型路由（文生图默认 `POST /v1/images/generations`，参考图/Mask 重绘 `POST /v1/images/edits`，提示词助手 `POST /v1/chat/completions`，`xai-compatible` 支持持久化 base64 与异步视频轮询）。
- **Go 原生桌面端（`apps/desktop-go`）**：基于 Wails 的原生桌面壳，与现有 Web 前端共用 Go 服务端与本地数据目录；旧 Electron 打包（`apps/desktop`）仍保留升级兼容，支持 `image-agent-studio-core-update-*.zip` 热更新与 `npm run check:local`。
- **单容器与极简配置**：`Dockerfile` 新增 `studio-go-allinone` 目标，将 Go 服务与前端静态资源打包进单个容器；`.env.example` 已按 Quick Start / Deployment / Advanced 三段收敛整理。
- **数据安全与可靠性**：个人 Provider 模型同步默认阻断私网/环回地址（需运维显式开启 `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true`）；资产上传校验白名单 MIME 并附带 `X-Content-Type-Options: nosniff`；主提示词支持最高 100,000 JavaScript 字符并在超限时明确提示；支持个人备份导入导出、进程中断恢复与私人/公开灵感隔离。

架构与 Go 核心细节见 [docs/architecture-v1.md](./docs/architecture-v1.md) 和 [docs/GO-SERVER-CORE.md](./docs/GO-SERVER-CORE.md)。**Image Agent Canvas** 是独立的 Codex 插件仓库，不打包进本工作站。

## 边界说明

这个仓库刻意只做工作站这一层。它不是模型供应商、不是账号池、不是计费系统、不是网关后端。

Image Agent Studio 负责：

- 创作工作台界面。
- 项目、场景、镜头，以及提示词/参考图连续性。
- Provider 选择与路由规划。
- 无限画布和图片分支关系。
- 会话、任务、历史和生成资产持久化。
- Docker、Nginx、VPS 部署示例。

接入的官方 API、NewAPI、Sub2API 或自定义网关负责：

- 账号和 API Key。
- 模型可用性。
- 额度与计费。
- 上游路由、Provider 侧重试和失败处理。
- Provider 自己的内容策略和审核行为。

更多边界见 [SECURITY.md](./SECURITY.md) 和 [docs/PROVIDERS.md](./docs/PROVIDERS.md)。

## 截图

截图使用演示数据，Key 已打码。

![中文工作台](docs/screenshots/workstation-zh.png)

![英文工作台](docs/screenshots/workstation-en.png)

## 本地运行

```bash
npm install
cp .env.example .env.local
npm run dev:studio
```

如果本地要测试真实云端网关，可以在 `.env.local` 里配置：

```env
VITE_DEV_AI_GATEWAY_PROXY_TARGET=https://your-gateway-domain
```

这样本地页面请求 `/v1`、`/api` 和 `/login` 时会经过 Vite 代理，避免浏览器 CORS 问题。

## 生产构建

部署在根路径：

```bash
npm run build
```

部署在 `/studio/` 子路径：

```bash
STUDIO_BASE_PATH=/studio/ npm run build
```

Windows PowerShell：

```powershell
$env:STUDIO_BASE_PATH="/studio/"
npm run build
Remove-Item Env:\STUDIO_BASE_PATH
```

上线时上传 `dist/` 里的文件，不要直接上传源码根目录的 `studio.html`。

## 最小环境变量

```env
VITE_AI_GATEWAY_BASE_URL=https://gateway.example.com
VITE_AI_GATEWAY_MODEL_BASE_URL=https://gateway.example.com
VITE_AI_IMAGE_ROUTE=auto
VITE_AI_RESPONSES_MODEL=gpt-5.5
VITE_AI_GATEWAY_LOGIN_URL=https://studio.example.com/login
VITE_STUDIO_HISTORY_BASE_URL=https://studio.example.com
VITE_STUDIO_BACK_URL=/
VITE_STUDIO_LIBRARY_AUTH_REQUIRED=false
VITE_DEV_AI_GATEWAY_PROXY_TARGET=https://gateway.example.com
```

说明：

- `VITE_AI_GATEWAY_BASE_URL` 用于登录、用户资料和 Key 列表。
- `VITE_AI_GATEWAY_MODEL_BASE_URL` 用于 `/v1/models`、图片生成、图片编辑和提示词助手。
- `VITE_AI_IMAGE_ROUTE=auto` 会让文生图走 `/v1/images/generations`，参考图和 Mask 走 `/v1/images/edits`。
- 只有上游明确支持 `/v1/responses` 生图时，才把 `VITE_AI_IMAGE_ROUTE` 改成 `responses`。
- `VITE_STUDIO_LIBRARY_AUTH_REQUIRED=true` 只适合已经接好 `/studio-api/library` 鉴权素材库的生产环境。

## 标准 VPS 目录

新的独立部署建议使用：

```text
/opt/image-agent-studio-repo/     # Git 仓库 checkout
/var/www/image-agent-studio/      # 构建后的静态文件
/opt/image-agent-studio/          # Node 历史/会话服务
/var/lib/image-agent-studio/      # 历史、会话、队列、生成图片和受保护素材库
```

已有 VPS 可以继续沿用旧路径，例如 `/var/www/ohlaoo-studio`、`/opt/image-sub2api-studio`、`/var/lib/image-sub2api-studio`。更新时显式传入这些路径即可，避免旧历史、队列、生成图片和受保护素材库因为更名而看起来丢失。

新服务器第一次安装：

```bash
sudo REPO_URL=https://github.com/margetrp-hub/image-agent-studio.git \
  BRANCH=main \
  bash -c 'git clone --branch "$BRANCH" "$REPO_URL" /opt/image-agent-studio-repo && bash /opt/image-agent-studio-repo/deploy/install.sh'
```

标准 Git 同步更新：

```bash
cd /opt/image-agent-studio-repo
sudo bash deploy/upgrade.sh
```

旧 Oh Laoo VPS 保留当前路径的更新方式：

```bash
cd /opt/image-agent-studio-repo

sudo BRANCH=main \
  REPO_DIR=/opt/image-agent-studio-repo \
  STATIC_DIR=/var/www/ohlaoo-studio \
  SERVICE_DIR=/opt/image-sub2api-studio \
  DATA_DIR=/var/lib/image-sub2api-studio \
  SERVICE_NAME=image-sub2api-studio-history \
  BASE_PATH=/studio/ \
  PUBLIC_STUDIO_URL=https://studio.ohlao.cfd/studio/ \
  REQUIRE_LIBRARY=1 \
  bash deploy/sync-from-git.sh
```

相关文档：

- [部署指南](docs/DEPLOY.zh-CN.md)
- [Docker 生产部署](docs/DOCKER.zh-CN.md)
- [VPS 直接同步 Git 仓库部署](docs/VPS-GIT-SYNC.zh-CN.md)
- [服务器更新说明](deploy/UPDATE-SERVER.zh-CN.md)
- [Provider 和适配器说明](docs/PROVIDERS.md)
- [Release Notes](RELEASE_NOTES.md)

## Release 包

生产环境优先使用 Git 同步。无法直接从 GitHub 拉取时，可以生成 zip 包：

```bash
npm run package:release
```

会生成：

- `image-agent-studio-core-update-*.zip`：静态前端文件。
- `image-agent-studio-service-update-*.zip`：服务脚本和部署文档，标准目标目录是 `/opt/image-agent-studio`。

## Docker 部署

Docker Compose 会启动两个容器：

- `studio-web`：Nginx 静态前端和同源代理。
- `studio-history`：历史图库、当前会话、任务队列和生成图片资产持久化服务。

```bash
cp .env.example .env
docker compose up --build -d
```

默认访问：

```text
http://localhost:8080/studio/
```

持久化数据保存在 `studio-data` volume。不要执行 `docker compose down -v`，除非你明确要删除历史图库、队列和生成图片。

宿主机上已有 OpenAI 兼容网关时：

```env
AI_GATEWAY_UPSTREAM=http://host.docker.internal:8080
```

远程网关：

```env
AI_GATEWAY_UPSTREAM=https://your-gateway-domain
```

完整说明见 [docs/DOCKER.zh-CN.md](./docs/DOCKER.zh-CN.md)。

## 桌面端打包（Go 原生 & Electron 兼容）

`v1.0.33+` 优先推荐零 Node / 零 Electron 依赖的纯 Go Windows Edge WebView2 桌面端，同时保留兼容 Electron 打包脚本：

```bash
npm run package:desktop:go   # 产出 pure-Go desktop-go-windows-amd64.zip 与 server-go-linux-amd64.tar.gz
npm run package:windows      # 兼容 Electron + Node 运行时包
```

`.exe` 和 Release 产物不提交进 Git 仓库。更多见 [Windows 桌面说明](docs/WINDOWS-DESKTOP.zh-CN.md)。

## 验证

不消耗生图额度的本地检查：

```bash
npm run check:local
```

持久化、备份和弹窗的加固回归（已包含在 `check:local` 中）：

```bash
npm run check:hardening
```

覆盖并发写入、多行提示词与生成参数、分享资产副本、视频字节范围、备份预验证，以及带认证的分享预览和弹窗交互。使用本地模拟数据，不触发付费生成；Go 检查在缺少工具链时仅执行静态契约检查。

部署相关的快速检查：

```bash
npm run check:deploy
npm run check:docker
npm run check:env
npm run check:docs
npm run check:studio-build
```

Docker 可用时：

```bash
npm run smoke:docker
```

Provider 路由检查：

```bash
npm run check:providers
```

账号型网关合约检查，不会发起付费生图：

```bash
AI_GATEWAY_BASE_URL=https://gateway.example.com \
AI_GATEWAY_EMAIL=you@example.com \
AI_GATEWAY_PASSWORD='your-password' \
npm run check:gateway
```

## 项目结构

```text
apps/
  web/                               联调中的项目型工作台
  server-go/                         逐步迁移的 Go 控制与数据核心
  desktop/                           Electron 打包与运行边界
  miniapp/ 和 android/               客户端边界，尚非完整产品
packages/
  contracts/                         Provider 中立 JSON Schema
  theme/                             多端语义主题 token
src/
  studio.jsx                         兼容现有生产的工作台 UI
  studio/                            Provider、存储、错误和工作流工具
scripts/
  image-agent-studio-history-service.mjs     Node Studio 服务入口
  image-sub2api-studio-history-service.mjs   旧部署兼容包装
deploy/
  image-agent-studio-history.service
  nginx-image-agent-studio.conf
  sync-from-git.sh
docs/
  architecture-v1.md                 架构与进度事实源
  migration-v1.md                    分阶段迁移和回滚计划
  adapters/                          Provider 适配契约
public/
  cases.json
  inspirations.json
  style-library.json
```

## 授权

代码使用 [MIT License](LICENSE)。社区提示词模板在适用时遵循 `CC BY 4.0`。第三方依赖、提示词来源、用户自行接入的素材库和外部 Provider 服务遵循各自的许可证或服务条款。
