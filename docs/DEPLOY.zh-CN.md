# 部署指南（`v1.0.34`）

[English](./DEPLOY.md) | 简体中文

这份指南面向 **Image Agent Studio** 自托管部署。自 `v1.0.34` 起，主线运行引擎为 **纯 Go 服务端（`apps/server-go`，内置 `modernc.org/sqlite` WAL）**，无需外部数据库；同时保留 Node 历史服务兼容路径供既有网关/VPS 站点平滑升级。

根据部署规模选择最合适的方式：

- **单容器 Go 极简一体版（个人/小团队推荐）**：使用 [deploy/quickstart/docker-compose.go.yml](../deploy/quickstart/docker-compose.go.yml)，一条命令同时拉起前端、`studio-server` Go 二进制与 SQLite WAL 持久化（详见 [Docker 生产部署](./DOCKER.zh-CN.md)）。
- **独立纯 Go 二进制 VPS 部署**：直接从 GitHub Releases 下载 `image-agent-studio-server-go-v*-linux-{amd64,arm64}.tar.gz`，配合 `STUDIO_RUNTIME_MODE=production` 与 Nginx 反代运行。
- **网关轻量 Compose（Sub2API / New API）**：使用根目录 `docker-compose.yml`（默认 `STUDIO_AUTH_MODE=gateway`），不构建管理后台，不启用注册与积分数据库，账号与额度由上游网关托管。

无论使用哪种模式，都请把 `STUDIO_DATA_DIR` 指到持久目录（如 `/var/lib/image-agent-studio` 或命名 Docker Volume），避免容器或服务重建后丢失会话、历史图库与资产。

## 1. 准备环境

- **Go 1.26+**（如需从源码编译 `apps/server-go` 或 `apps/desktop-go`，支持 `CGO_ENABLED=0`）。
- **Node.js 22.12+**（构建前端 Vite 资源、运行本地校验脚本，或启用 Node 兼容服务）。
- **Docker**（可选，用于单容器快速启动或网关 Compose 编排）。
- 一个可访问的生成接口：OpenAI 官方、Google Gemini、xAI Grok、OpenRouter、NewAPI 或 Sub2API。

```bash
npm ci
cp .env.example .env.local
```

Windows PowerShell：

```powershell
Copy-Item .env.example .env.local
```

## 2. 本地运行（1 条命令推荐）

```bash
npm run dev:local
```

脚本会自动编译/拉起本地纯 Go 后端（`127.0.0.1:8787`，若未安装 Go 则回退至 Node 历史兼容服务）与 Vite 前端（`127.0.0.1:5173`），直接打开 `http://127.0.0.1:5173/studio.html` 即可（Vite 自动代理 `/studio-api`）。

> 如需单独运行 Node 网关兼容后端：`STUDIO_AUTH_MODE=gateway STUDIO_GATEWAY_TYPE=sub2api STUDIO_GATEWAY_AUTH=api-key AI_GATEWAY_BASE_URL=https://gateway.example.com npm run history:service`。

## 3. 生产构建

根路径：

```bash
npm run build
```

`/studio/` 子路径：

```bash
npm run build:studio
```

Windows PowerShell：

```powershell
npm run build:studio
```

构建产物在 `dist/`，不要提交到 GitHub。

## 4. 标准 VPS + Nginx

新部署建议目录：

```text
/var/www/image-agent-studio/      # 静态文件
/opt/image-agent-studio/          # Node 历史/会话服务
/var/lib/image-agent-studio/      # 历史、会话、队列、生成图片和受保护素材库
```

标准 Git 同步部署：

```bash
sudo git clone https://github.com/margetrp-hub/image-agent-studio.git \
  /opt/image-agent-studio-repo

sudo AI_GATEWAY_BASE_URL=https://gateway.example.com \
  STUDIO_GATEWAY_TYPE=sub2api STUDIO_GATEWAY_AUTH=api-key \
  bash /opt/image-agent-studio-repo/deploy/install.sh
```

后续更新：

```bash
cd /opt/image-agent-studio-repo
sudo bash deploy/upgrade.sh
```

在 `/etc/image-agent-studio.env` 持久保存网关配置，后续升级也使用同一配置：

```env
STUDIO_AUTH_MODE=gateway
STUDIO_GATEWAY_TYPE=sub2api
STUDIO_GATEWAY_AUTH=api-key
AI_GATEWAY_BASE_URL=https://gateway.example.com
```

手动安装 systemd 时先准备上述文件，再使用：

```bash
sudo cp /opt/image-agent-studio/deploy/image-agent-studio-history.service \
  /etc/systemd/system/image-agent-studio-history.service
sudo systemctl daemon-reload
sudo systemctl enable --now image-agent-studio-history
curl http://127.0.0.1:8787/studio-api/health
```

把 `deploy/nginx-image-agent-studio.conf` 合并到 Nginx server block，并替换：

- `studio.example.com`：Studio 域名。
- `/var/www/image-agent-studio/`：实际静态目录。

验证并重载：

```bash
sudo nginx -t
sudo systemctl reload nginx
```

## 5. 旧部署目录迁移与兼容说明

已有 Studio 独立账号的部署需显式保留 `STUDIO_AUTH_MODE=standalone`、`VITE_STUDIO_STANDALONE=true` 和原数据目录；不要直接切换身份体系。切换到网关前先以原账号导出个人备份，再以新身份恢复。旧配置只用于迁移兼容，两种部署仍维护在同一仓库。

如果线上沿用了早期的自定义目录布局（如 `/var/www/legacy-studio/`、`/opt/image-sub2api-studio/`、`/var/lib/image-sub2api-studio/`），可在同步脚本中显式指定：

```bash
cd /opt/image-agent-studio-repo

sudo BRANCH=main \
  STATIC_DIR=/var/www/legacy-studio \
  SERVICE_DIR=/opt/image-sub2api-studio \
  DATA_DIR=/var/lib/image-sub2api-studio \
  SERVICE_NAME=image-sub2api-studio-history \
  PUBLIC_STUDIO_URL=https://studio.example.com/studio/ \
  REQUIRE_LIBRARY=1 \
  bash deploy/sync-from-git.sh
```

这样旧历史、会话、队列、生成图片和私有素材库不会因为目录升级而丢失。

## 6. Docker

Docker 形态包含两个容器：

- `studio-web`：Nginx 静态前端和同源代理。
- `studio-history`：历史图库、当前画布会话、队列任务和本地化图片资产持久化服务。

```bash
cp .env.example .env
# 编辑 .env：填写 AI_GATEWAY_BASE_URL，选择 STUDIO_GATEWAY_TYPE。
npm run check:docker
docker compose up --build -d
npm run ops:self-check
```

默认访问：

```text
http://localhost:8080/studio/
```

如果 OpenAI 兼容网关在宿主机 `127.0.0.1:8080`：

```env
AI_GATEWAY_BASE_URL=http://host.docker.internal:8080
# Linux 宿主机需在 docker-compose.yml 启用 extra_hosts: ["host.docker.internal:host-gateway"]，
# 并仅在可信内网下显式设置以允许私网出站：
STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true
```

远程网关：

```env
AI_GATEWAY_BASE_URL=https://gateway.example.com
```

更多见 [Docker 生产部署](./DOCKER.zh-CN.md)。

## 7. 生成链路

推荐链路：

```text
文生图：POST /v1/images/generations
参考图 / Mask：POST /v1/images/edits
提示词助手：POST /v1/chat/completions
```

`/v1/responses` 只用于显式兼容测试。不要把普通生图默认改回 `/v1/responses`。

## 8. 素材库与防爬

前端已经加载的图片、JSON 和提示词无法靠前端代码彻底隐藏。生产部署建议：

- 不把完整图库和提示词直接放到静态目录。
- 通过 `/studio-api/library` 按登录态返回素材。
- Nginx 对 `/studio/images/`、`/studio/cases.json`、`/studio/inspirations.json` 返回 404 或加鉴权。
- 添加 `X-Robots-Tag: noindex, nofollow, noarchive`。
- 如果启用受保护素材库，构建前设置 `VITE_STUDIO_LIBRARY_AUTH_REQUIRED=true`，并先确认 `/studio-api/library` 能返回数据。

仓库里的 `deploy/nginx-image-agent-studio.conf` 已包含基础保护示例。

## 9. 可选网关合约检查

旧 Sub2API 账号协议可以运行（此脚本不代表 New API 账号适配验收）：

```bash
AI_GATEWAY_BASE_URL=https://gateway.example.com \
AI_GATEWAY_EMAIL=you@example.com \
AI_GATEWAY_PASSWORD='your-password' \
npm run check:gateway
```

这个检查只验证登录、用户资料和 Key 列表，不会发起付费生成。旧的 `SUB2API_*` 变量和 `npm run check:sub2api` 仍作为兼容别名保留。

## 10. 发布前检查

```bash
npm run build
npm run check:deploy
npm run check:docker
npm run check:env
npm run check:docs
npm run check:studio-build
git diff --check
git status --short --ignored
```

Docker 可用时再跑：

```bash
npm run smoke:docker
```
