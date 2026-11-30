# Docker 生产部署与容器自托管指南

[English](./DOCKER.md) | 简体中文

Image Agent Studio 提供两种官方 Docker 部署形态，覆盖极简个人使用与网关生产接入：

1. **单容器 Go 极简一体版（`deploy/quickstart/docker-compose.go.yml`）** —— 单非 root 容器（`studio-go-allinone`），内置纯 Go 生产服务端、已构建前端与内嵌 SQLite WAL；无需手写 Nginx 配置或外部数据库。
2. **标准拆分网关 Compose（`docker-compose.yml`）** —— 非特权 Nginx（`nginxinc/nginx-unprivileged:1.27-alpine`，容器端口 `8080`）+ 持久化服务（`studio-history` / `image-agent-studio-history:local`，端口 `8787`）+ 可选 `gradual-go` Profile（`studio-server-go`）。

---

## 1. 单容器 Go 极简一体版（推荐个人与小团队）

```bash
# 仓库源码 Compose 一键版
docker compose -f deploy/quickstart/docker-compose.go.yml up --build -d

# 或免编译直接拉取 GHCR 官方多架构镜像（含只读根文件系统与全权剥离加固）
docker run -d --name image-agent-studio \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 -v studio-go-data:/data \
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

**Windows PowerShell**（GHCR `standalone` 多用户积分站免编译示例；采用独立容器名 `image-agent-studio-standalone` 与数据卷 `studio-standalone-data` 避免冲突，若 `8080` 已被 `image-agent-studio` 占用请先 `docker stop image-agent-studio`）：

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
docker run -d --name image-agent-studio-standalone `
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  --cap-drop ALL --security-opt no-new-privileges:true `
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data `
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true -e STUDIO_MASTER_KEY="$MasterKey" `
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

- **默认访问地址**：`http://localhost:8080/studio/`（`standalone` 模式访问 `http://localhost:8080/studio/admin.html` 可直接在页面完成首次管理员创建；内置 CLI 创建命令——**Bash**：`printf '%s\n' 'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin`，**PowerShell**：`'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin`）。
- **默认认证模式**：`STUDIO_AUTH_MODE=local`（本机回环容器开箱零配置直通；当 `STUDIO_ALLOWED_ORIGINS` 含非回环源时自动生成并持久化卷内 `/data/.local-workspace-token`，可通过 `docker exec image-agent-studio cat /data/.local-workspace-token` 查看；**公网/局域网暴露安全提醒**：请勿在公网或不可信局域网下裸绑无令牌 `local` 端口，务必经反向代理传入非回环 `Host` + `STUDIO_ALLOWED_ORIGINS` 或显式设置 `STUDIO_LOCAL_WORKSPACE_TOKEN` / `STUDIO_BOOTSTRAP_TOKEN`）。
- **上传与图片大小上限**：默认单次请求体上限 **120 MiB**（`STUDIO_MAX_BODY_BYTES=125829120` / Nginx `120m`）、单张图片上限 **32 MiB**（`STUDIO_MAX_IMAGE_BYTES=33554432`）、灵感分享单视频原始文件上限 **88 MiB**（已预留 Base64 JSON 编码开销）。
- **持久化存储**：挂载命名 Docker Volume `studio-go-data`（`local`）或 `studio-standalone-data`（`standalone`）至容器内 `/data`。
- **内置运行时加固**：非 root 用户 `studio`（UID 1000）、`read_only: true` 根文件系统 + `/tmp` `tmpfs`、`no-new-privileges:true`、`cap_drop: [ALL]`、`mem_limit`/`pids_limit` 资源约束，内置 `/usr/local/bin/studio-server -healthcheck` 自探活。
- **回环绑定**：默认绑定 `127.0.0.1:${STUDIO_PORT:-8080}`（可通过 `.env` 或环境中 `STUDIO_BIND_HOST=0.0.0.0` 对反代或局域网开放）。

如需覆盖端口、切换模式（`gateway` / `standalone`）或设置 `STUDIO_BASE_PATH`，请先复制 `deploy/quickstart/.env.quickstart.example` 为 `deploy/quickstart/.env.quickstart` 后加 `--env-file` 重建容器：

**Bash / Linux / macOS**：

```bash
cp deploy/quickstart/.env.quickstart.example deploy/quickstart/.env.quickstart
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

**Windows (`PowerShell` 5.1 / 7+)**：

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
$envFile = Join-Path $PWD 'deploy/quickstart/.env.quickstart'; $srcFile = if (Test-Path $envFile) { $envFile } else { Join-Path $PWD 'deploy/quickstart/.env.quickstart.example' }
$lines = @(Get-Content -Encoding UTF8 $srcFile | Where-Object { $_ -notmatch '^STUDIO_(AUTH_MODE|CREDITS_ENABLED|MASTER_KEY)=' }) + @('STUDIO_AUTH_MODE=standalone','STUDIO_CREDITS_ENABLED=true',"STUDIO_MASTER_KEY=$MasterKey")
[IO.File]::WriteAllLines($envFile, $lines, [Text.UTF8Encoding]::new($false))
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

---

## 2. 标准网关生产 Compose（`docker-compose.yml`）

适合已有 **Sub2API** 或 **New API** 管理用户与额度的生产站点：

- 镜像默认构建：`image-agent-studio-web:local`（同源 Nginx，默认不构建后台页，注入完整 `Content-Security-Policy` 与 `X-Frame-Options: DENY`）与 `image-agent-studio-history:local`（同源 `/studio-api/` 服务）。

```bash
cp .env.example .env
# 编辑 .env：至少填写 AI_GATEWAY_BASE_URL、STUDIO_GATEWAY_TYPE、STUDIO_ALLOWED_ORIGINS
docker compose --env-file .env.example config
npm run check:docker
docker compose up --build -d
```

最小 `.env` 示例：

```env
STUDIO_BIND_HOST=127.0.0.1
STUDIO_PORT=8080
AI_GATEWAY_BASE_URL=https://gateway.example.com
STUDIO_GATEWAY_TYPE=sub2api
STUDIO_GATEWAY_AUTH=api-key
STUDIO_AUTH_MODE=gateway
STUDIO_ALLOWED_ORIGINS=https://studio.example.com
STUDIO_VERSION=1.0.36
```

### 反向代理子路径、Trusted Proxies 与访问宿主机网关

- **`studio-go-allinone` 预构建 `/studio/` 前缀说明**：GHCR 预构建镜像与 `deploy/quickstart/docker-compose.go.yml` 中的静态前端默认按 `/studio/` 路径前缀编译打包；上游反代建议保留 `/studio/` 与 `/studio-api/` 原路径转发（可在根路径 `/` 配置 `302 -> /studio/`），避免改写静态资源前缀。
- 若工作台前面还有独立 Nginx / Caddy / Traefik / Cloudflare，请设置 `STUDIO_TRUSTED_PROXIES`（逗号分隔 CIDR/IP，例如 `10.0.0.0/8,172.16.0.0/12`），确保 Go 服务端（`apps/server-go`）仅信任来自反代的 `X-Forwarded-For` / `X-Forwarded-Proto`（由 Go 服务端运行时消费）。
- 若部署于自定义子路径（例如 `/studio`），可在 Go 服务设置 `STUDIO_BASE_PATH=/studio`（注意：预构建镜像中的前端静态资源已固化 `/studio/` 前缀，若修改为非 `/studio` 子路径需同步传 `--build-arg STUDIO_BASE_PATH=/你的路径/` 重新编译前端）。
- 默认配置已移除 `host.docker.internal:host-gateway` 注入；若容器需要直连宿主机网关，可按 `docker-compose.yml` 注释按需取消 `extra_hosts` 注释并在必要时显式启用 `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true`。

---

## 3. 常用运维、备份与升级自检

```bash
# 校验 Compose 语法、只读容器加固、CSP 及 quickstart/lite 契约
npm run check:docker

# 全流程容器端到端回归（含构建、会话持久化与重启恢复）
npm run smoke:docker

# 生产升级前后自动备份与状态自检（若管理单容器 quickstart 环境请使用 :quickstart 变体）
npm run ops:self-check
npm run ops:upgrade
npm run ops:self-check:quickstart
npm run ops:upgrade:quickstart

# 显式跳过备份或跳过镜像拉取的离线升级标志（仅在已自行备份时使用）
STUDIO_SKIP_BACKUP=true STUDIO_SKIP_PULL=true npm run ops:upgrade

# 查看实时健康探活
curl -fsS http://127.0.0.1:8080/studio-api/health
```

> 警告：除非确定要彻底清空用户历史、画布会话、任务队列与本地生成图片，切勿执行 `docker compose down -v`。
