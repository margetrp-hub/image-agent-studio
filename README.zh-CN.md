# Image Agent Studio

[![CI](https://github.com/margetrp-hub/image-agent-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/margetrp-hub/image-agent-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go 1.26](https://img.shields.io/badge/Go-1.26-00ADD8.svg)](./apps/server-go/go.mod)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933.svg)](./package.json)
[![Release](https://img.shields.io/github/v/release/margetrp-hub/image-agent-studio)](https://github.com/margetrp-hub/image-agent-studio/releases)

**[简体中文](./README.zh-CN.md)** · **[English](./README.md)** · **[在线演示](https://studio.yhoo.lol/studio/)** · **[3 分钟快速上手](./docs/QUICKSTART.zh-CN.md)** · **[文档总目录](./docs/README.md)**

开源自托管 AI 图像与视频创作工作站 —— 在同一工作区内打通提示词工程、参考图生图、Mask 局部重绘、无限画布分支迭代、任务队列与持久化资产管理。自 `v1.0.34` 起采用 **纯 Go 服务端（内置 SQLite WAL）** 与 **零 Electron 依赖 Edge WebView2 桌面端（`apps/desktop-go`）**。

> **原生多协议模型支持**：开箱内置 **xAI Grok**（`https://api.x.ai/v1`、`grok-imagine-image`、`xai-compatible` 异步视频轮询）、**OpenAI**（`gpt-image-2`、`/v1/images/edits`、`/v1/responses`）、**Google Gemini**（原生 `/v1beta` 生图分发）、**OpenRouter**、**NewAPI** 与 **Sub2API** 一键预设与服务端适配。

![Image Agent Studio 中文工作台](docs/screenshots/workstation-zh.png)

<details>
<summary>更多实景截图：亮色主题、灵感广场与 390px 移动端画布（点击展开）</summary>

<p align="center">
  <img src="docs/screenshots/workstation-light-zh.png" alt="Image Agent Studio 亮色主题工作台（中文）" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/gallery-zh.png" alt="Image Agent Studio 灵感广场与预设筛选（中文）" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/mobile-zh.png" alt="Image Agent Studio 390px 移动端画布工作流（暗色中文）" width="390" />
</p>

</details>

<p align="center">
  <img src="docs/screenshots/canvas-workflow-zh.png" alt="Image Agent Studio 无限画布分支派生工作流" width="100%" />
</p>

---

## 60 秒快速上手

**2 问极简决策树** —— 5 秒选出最适合你的启动方式：

1. **平时使用 Docker 吗？**
   - **不用（Windows 本机直接画图）** → 下载 **Windows 纯 Go 桌面绿包 `.zip`**（方式 1，双击即用）。
   - **不用（macOS / Linux 本机）** → 使用 **方式 3** 直接从源码拉起（`npm ci && npm run dev:local`）。
   - **用 Docker** → 看第 2 问。
2. **需要内置多用户账号与积分后台吗？**
   - **不需要（个人使用或已挂载 Sub2API / NewAPI 网关）** → 运行 **Go 单容器极简版**（方式 2）或 **网关模式 Compose**（方式 4）。
   - **需要（团队多用户账号、加密上游渠道密钥与积分/CDK 账本）** → 启动下方 **免编译 GHCR 独立多用户容器**，访问 `/studio/admin.html` 初始化管理员。

| 使用方式 | 适用人群 | 启动命令 / 下载 | 文档 |
| :--- | :--- | :--- | :--- |
| **1. Windows 纯 Go 桌面版（推荐）** | 个人创作者，零命令行/Docker 门槛 | 从 [Releases](https://github.com/margetrp-hub/image-agent-studio/releases) 下载 `image-agent-studio-desktop-go-v*-windows-amd64.zip` 解压运行 | [桌面端说明](./docs/WINDOWS-DESKTOP.zh-CN.md) |
| **2. Go 单容器极简版** | 个人或团队 1 条命令自托管（内置前端 + Go + SQLite） | `docker run -d --name image-agent-studio --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges:true -p 127.0.0.1:8080:8080 -v studio-go-data:/data ghcr.io/margetrp-hub/image-agent-studio:latest` → `http://localhost:8080/studio/` | [Docker 部署](./docs/DOCKER.zh-CN.md) |
| **3. 本地源码一键开发** | 开发者、macOS/Linux 本地运行与贡献者 | `npm ci && npm run dev:local` → `http://127.0.0.1:5173/studio.html` | [贡献指南](./CONTRIBUTING.zh-CN.md) |
| **4. 网关模式 Docker Compose** | 已有 **Sub2API / NewAPI** 的多用户站点 | `cp .env.example .env`（填 `AI_GATEWAY_BASE_URL` 与 `STUDIO_ALLOWED_ORIGINS`），执行 `docker compose up --build -d` → `http://localhost:8080/studio/` | [供应商与适配](./docs/PROVIDERS.md) |

<details>
<summary>免编译 GHCR 独立多用户积分站一键启动（支持 Bash 与 Windows PowerShell）</summary>

> 容器隔离提示：采用独立容器名 `image-agent-studio-standalone` 与独立数据卷 `studio-standalone-data`，避免与方式 2 冲突；若 `:8080` 已被占用，请先 `docker stop image-agent-studio` 或更换端口（`-p 127.0.0.1:8081:8080 -e STUDIO_ALLOWED_ORIGINS=http://localhost:8081,http://127.0.0.1:8081`）。请保持 `--read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges:true`。

**Linux / macOS / Git Bash (`bash`)**：

```bash
docker run -d --name image-agent-studio-standalone \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data \
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true \
  -e STUDIO_MASTER_KEY="$(openssl rand -hex 32)" \
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

**Windows (`PowerShell`)**：

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
docker run -d --name image-agent-studio-standalone `
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  --cap-drop ALL --security-opt no-new-privileges:true `
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data `
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true `
  -e STUDIO_MASTER_KEY="$MasterKey" `
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

启动后访问 `http://localhost:8080/studio/admin.html` 即可在页面引导中直接初始化首个管理员（公网访问请配置 `STUDIO_BOOTSTRAP_TOKEN`，或使用容器命令——**Bash**：`printf '%s\n' 'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin` / **PowerShell**：`'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin`）。若使用 `deploy/quickstart/docker-compose.go.yml` 管理，可用 `npm run ops:self-check:quickstart` 与 `npm run ops:upgrade:quickstart`。

</details>

### 三种运行模式对比（`local` / `gateway` / `standalone`）

| 运行模式（`STUDIO_AUTH_MODE`） | 适用场景 | 账号与密钥归属 | 持久化存储 |
| :--- | :--- | :--- | :--- |
| **`local`**（桌面端 / 单容器快速版） | 个人创作与私密自托管 | 本机回环零配置直通（非回环 Origin 自动持久化 `.local-workspace-token`，也可手动指定 `STUDIO_LOCAL_WORKSPACE_TOKEN`） | 本地 `data/` 与 SQLite WAL |
| **`gateway`**（标准 Compose 默认） | 已有 Sub2API / NewAPI 团队站 | 账号与额度归属上游网关；手动 API Key 仅存 `sessionStorage` | 网关凭据 + Studio 工作区 |
| **`standalone`**（独立多用户站点） | 团队/商业积分与平台模型分发 | PBKDF2-SHA256 独立账号、AES-256-GCM 渠道密钥与积分/CDK 账本 | 纯 Go SQLite WAL（`auth.sqlite`） |

**独立多用户积分站（`standalone`）Compose 快速启动**（单容器含账号与积分台账，Windows PowerShell 命令见 [Docker 部署手册](./docs/DOCKER.zh-CN.md)）：

```bash
cp deploy/quickstart/.env.quickstart.example deploy/quickstart/.env.quickstart && sed -i.bak '/^STUDIO_AUTH_MODE=/d;/^STUDIO_CREDITS_ENABLED=/d;/^STUDIO_MASTER_KEY=/d' deploy/quickstart/.env.quickstart && rm -f deploy/quickstart/.env.quickstart.bak
printf "STUDIO_AUTH_MODE=standalone\nSTUDIO_CREDITS_ENABLED=true\nSTUDIO_MASTER_KEY=%s\n" "$(openssl rand -hex 32)" >> deploy/quickstart/.env.quickstart
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

启动后访问 `http://localhost:8080/studio/admin.html` 完成首个管理员初始化创建（若为源码开发环境也可执行 `npm run auth:create-admin`；默认单次请求体上限为 **120 MiB**，单张图片上限为 **32 MiB**，灵感分享单视频原始文件上限为 **88 MiB**）。

---

## 新手引导与开箱体验

打开工作站后，内置新手引导帮你 1 分钟内完成首次出图：

- **7 个一键服务商预设**：**OpenAI 官方**、**Google Gemini**、**xAI Grok**、**OpenRouter**、**NewAPI / 聚合站**、**Sub2API**、**自定义兼容接口** —— 自动填好地址与默认模型。
- **URL 智能纠偏**：不小心粘贴了 `/v1/images/generations` 全路径、漏掉 `https://` 或多余尾斜杠，失焦或测试时自动整理。
- **连通测试 & 密钥核对**：内置「测试连接」并针对 401 密钥错误 / 404 路径问题 / 跨域给出清晰中文诊断；密钥支持小眼睛切换核对，也可先点「先跳过，随便看看」。
- **会话级密钥隔离**：手动填写真实 API Key 仅存当前标签页 `sessionStorage`，不会写入 `localStorage`、会话快照、历史记录或备份包。

### xAI Grok 原生集成细节

- **一键服务商预设**：[`src/studio/providers/presets.js`](./src/studio/providers/presets.js) 内置 `xai` 预设（默认 `https://api.x.ai/v1` 与 `grok-imagine-image` 文生图/编辑模型）。
- **纯 Go 生图与异步视频执行器**：[`apps/server-go/internal/executor/executor.go`](./apps/server-go/internal/executor/executor.go) 与 [`apps/server-go/internal/executor/video.go`](./apps/server-go/internal/executor/video.go) 实现 `AdapterXAIImages` 和 `AdapterXAIVideos`，支持异步视频任务轮询、`X-Client-Request-ID` 请求追踪透传及瞬态错误有界重试。
- **契约与单元测试**：由 `npm run check:xai`（[`scripts/check-xai-provider-contract.mjs`](./scripts/check-xai-provider-contract.mjs)）及 [`apps/server-go/internal/executor/video_test.go`](./apps/server-go/internal/executor/video_test.go) 持续校验。

![首次启动一键预设引导](docs/screenshots/onboarding-quickstart-zh.png)

---

## 核心特性与架构（`v1.0.34+`）

- **多协议智能路由**：
  - 文生图默认 `POST /v1/images/generations`，参考图/Mask 重绘 `POST /v1/images/edits`，提示词优化与以图反推提示词走 `POST /v1/chat/completions`，异步视频轮询支持 `xai-compatible` / `video-compatible`，原生支持 Google Gemini `/v1beta/models/{model}:generateContent`。
- **纯 Go 生产服务端（`apps/server-go`）**：
  - `CGO_ENABLED=0` 单二进制运行时，内置纯 Go `modernc.org/sqlite` WAL 模式；支持 `local`（本地单人）、`gateway`（挂载网关身份）与 `standalone`（独立多用户 PBKDF2-SHA256 + AES-256-GCM 凭据加密 + 积分/CDK 账本）三种模式。
  - 默认启用全栈 SSRF 防护（`netguard` 拦截内网、IPv4-mapped IPv6、CGNAT 与云元数据并执行 DNS Pinning 与重定向禁止）、受信任代理 `TrustedProxies` 限流、SVG CSP 沙盒、`0700/0600` 原子文件落盘与响应脱敏。
- **纯 Go Windows 桌面端（`apps/desktop-go`）**：
  - 通过 `//go:embed all:dist` 将前端产物直接打进可执行文件，借助系统内置 Edge WebView2 渲染；支持同级 `data/` / `portable.flag` 绿色便携模式、稳定端口探测（`18787..18799`）与 `Ctrl + Shift + D` 本地/远端无缝切换。
- **专业创作工具链与只读 Agent 桥接**：
  - 单图工作流 + 无限画布父子派生连线、A/B 滑块对比（`CompareOverlay`）、`Ctrl/Cmd + K` 命令面板、PNG `tEXt` 元数据嵌入与解析、纯前端批量 ZIP 打包导出、全量 **简体中文 / English** 双语切换，以及无密钥泄露风险的 **只读 Agent Bridge**（`GET /studio-api/agent/context` 与 `/studio-api/generation-jobs/stream` SSE —— 详见 [Agent Bridge 指南](./docs/AGENT-BRIDGE.md)）。

---

## 项目边界

Image Agent Studio 专注做好**创作工作台**这一层，不是模型网关、账号池或计费系统：

| Studio 负责 | 接入的服务商 / 网关负责 |
| :--- | :--- |
| 创作界面、无限画布与派生链路 | 模型推理与模型可用性 |
| 项目、提示词、参考图与 Mask 连续性 | 账号体系、API Key 与额度计费 |
| 协议路由规划与 SSE 队列状态跟踪 | 上游通道调度、重试与内容策略 |
| 本地/服务端会话、历史图库与资产持久化 | 上游 SLA 与价格政策 |

说明：**Image Agent Canvas** 是独立的 Codex 插件仓库，不打包进本工作站。

---

## 部署与发布资产

- **多架构容器与 VPS 部署**：支持拉取 `ghcr.io/margetrp-hub/image-agent-studio:latest`（`linux/amd64` + `linux/arm64` 免编译即跑）或源码自建；VPS Git 同步标准路径为 `/opt/image-agent-studio-repo`、`/var/www/image-agent-studio`、`/opt/image-agent-studio` 与 `/var/lib/image-agent-studio`（若只需网关轻量版，也可仅拷贝解压 `deploy/lite/` 归档包在 VPS 独立构建运行，详见 [VPS 部署指南](./docs/VPS-GIT-SYNC.zh-CN.md) 与 [部署预设索引](./deploy/README.md)）。
- **版本构建与离线升级包**：
  - `npm run package:desktop:go`：构建纯 Go Windows 桌面端 zip 与 Linux `amd64` / `arm64` 服务端 tar.gz（附 `.sha256`）。
  - `npm run package:release`：生成离线升级包 `image-agent-studio-core-update-*.zip` 与 `image-agent-studio-service-update-*.zip`。
  - `npm run package:lite`：生成无后台管理页面的网关轻量版 `image-agent-studio-lite-*.tar.gz`（详见 [Lite 发布说明](./docs/LITE-RELEASE.md)）。

---

## 演进路线图（Roadmap）

- **全链路 Go 后台调度与 Webhook 对等**：持续完善纯 Go 任务队列、恢复、Webhook 回调与多模态异步执行能力，进一步简化边缘与低配 VPS 部署。
- **跨平台 Go 原生桌面端**：在保留单文件绿包与 SQLite WAL 可移植性的基础上，逐步拓展 macOS / Linux 桌面封装。
- **可分享的工作流与风格配方**：支持工作流分镜连线与常用风格配方一键导入导出。

---

## 文档、验证与社区协作

完整文档请查看 **[文档总目录](./docs/README.md)**（含 [部署指南](./docs/DEPLOY.zh-CN.md) 与 [运维手册](./docs/OPERATIONS.zh-CN.md)）。常用回归校验命令：

```bash
# 查看命令速查表
npm run help

# 一键运行纯静态契约、构建与快速单元测试（无需 Chromium）
npm run check:fast

# 运行 Go 服务端与桌面端单元测试及静态检查（Bash / Zsh）
cd apps/server-go && go test -count=1 ./... && go vet ./... && cd ../desktop-go && go test -count=1 ./... && go vet ./... && cd ../..
# PowerShell (Windows):
# Push-Location apps/server-go; go test -count=1 ./...; go vet ./...; Pop-Location; npm run check:desktop:go

# 运行完整 Playwright 浏览器冒烟与持久化回归
npm run check:local
```

- 欢迎前往 **[GitHub Discussions](https://github.com/margetrp-hub/image-agent-studio/discussions)** 交流提问、展示作品或提议新服务商适配。
- 欢迎提 Issue 或 Pull Request：请先阅读 [CONTRIBUTING.zh-CN.md](./CONTRIBUTING.zh-CN.md)（[English](./CONTRIBUTING.md)）、[3 步新增服务商适配器指南](./docs/adapters/README.md#how-to-add-a-new-provider-adapter-3-step-developer-guide)、[CSS 样式层治理规范](./docs/CSS-ARCHITECTURE.md) 与 [行为准则](./CODE_OF_CONDUCT.md)。
- 安全漏洞请勿在公开 Issue 披露，请通过 [GitHub Security Advisories](./SECURITY.md) 私密提交。
- 欢迎加入社区交流 QQ 群：`260789529`。采用 [MIT License](./LICENSE) 开源。
