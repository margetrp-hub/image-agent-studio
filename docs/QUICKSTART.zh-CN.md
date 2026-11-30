# 3 分钟新手极简上手指南

[English](./QUICKSTART.md) | 简体中文

Image Agent Studio 从 `v1.0.34` 起提供纯 Go 引擎（内置 SQLite WAL 持久化，无需外部数据库与 Node 运行时）。

### 2 问极简决策树

1. **平时使用 Docker 吗？** 不用（Windows）→ **方式一（Windows 纯 Go 桌面绿包）**；不用（macOS / Linux）→ **方式三（Releases 下载 Linux 单二进制包或源码 `npm ci && npm run dev:local`）**；用 Docker → 看第 2 问。
2. **需要独立账号与积分后台吗？** 不需要（或接现有 Sub2API/NewAPI）→ **方式二（单容器 `local`）** 或 **方式四（网关模式）**；需要 → 运行下方 `standalone` 示例（`-e STUDIO_AUTH_MODE=standalone`）并访问 `/studio/admin.html` 初始化管理员。

---

## 方式一：Windows 纯 Go 桌面版（最简单，0 配置推荐）

适合个人在本地电脑直接使用，无需安装 Docker、Node.js 或配置反向代理：

1. 前往 [GitHub Releases](https://github.com/margetrp-hub/image-agent-studio/releases) 下载 `image-agent-studio-desktop-go-v<版本>-windows-amd64.zip`。
2. 解压后双击运行 `Image-Agent-Studio-Desktop.exe`。
3. 在弹出的 **「创建第一张图片」** 新手向导中：
   - 点选顶部的 **7 个一键预设**（`OpenAI 官方`、`Google Gemini`、`xAI Grok`、`OpenRouter`、`NewAPI / 聚合站`、`Sub2API`、`自定义兼容接口`），系统会自动填好接口地址与默认生图模型；
   - 粘贴你的 API Key（支持点击右侧小眼睛明文核对），也可直接点击 **测试连接** 检查连通性与可用模型数量；如果不小心粘贴了完整的 `/v1/images/generations` 或漏写了 `https://`，系统会自动帮你整理修正；
   - 点 **下一步** 输入提示词（或点选底部 **新手示例提示词**），点击 **生成第一张** 即可出图；如果想先浏览界面，也可点击 **先跳过，随便看看**。

> 提示：桌面端支持在 `.exe` 同级新建 `data/` 文件夹或 `portable.flag` 开启绿色便携模式；运行时按 `Ctrl + Shift + D` 可随时在「本地离线工作区」与「远程服务器」之间切换。

![首次启动一键预设引导](screenshots/onboarding-quickstart-zh.png)

---

## 方式二：Go 单容器一体版（极简 Docker 自托管）

只需 1 个轻量容器，同时托管前端静态页面、API 与 SQLite 数据卷，无需手写 Nginx 配置：

```bash
# 方式 A：直接拉取 GHCR 官方多架构预构建镜像（免本地编译，带只读/降权安全加固）
docker run -d --name image-agent-studio \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 -v studio-go-data:/data \
  ghcr.io/margetrp-hub/image-agent-studio:latest

# 方式 B：使用源码 Compose 构建并启动（配套运维：npm run ops:self-check:quickstart / npm run ops:upgrade:quickstart）
# 注意：修改 .env.quickstart 中的 STUDIO_PORT / STUDIO_BIND_HOST 后请务必追加 --env-file deploy/quickstart/.env.quickstart
docker compose -f deploy/quickstart/docker-compose.go.yml up --build -d
```

Windows PowerShell 免编译多用户站示例（独立容器名 `image-agent-studio-standalone` 与数据卷 `studio-standalone-data`，不与单人版冲突；若 8080 已占用可先 `docker stop image-agent-studio`）：

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
docker run -d --name image-agent-studio-standalone `
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  --cap-drop ALL --security-opt no-new-privileges:true `
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data `
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true -e STUDIO_MASTER_KEY="$MasterKey" `
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

打开浏览器访问（若 8080 端口已被 `image-agent-studio` 占用或准备改用下方 Compose，请先执行 `docker rm -f image-agent-studio image-agent-studio-standalone`；`standalone` 模式访问 `http://localhost:8080/studio/admin.html` 初始化首个管理员；容器也内建 CLI——**Bash**：`printf '%s\n' 'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin` / **PowerShell**：`'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin`；非回环跨机源会自动持久化卷内 `/data/.local-workspace-token`，可通过 `docker exec image-agent-studio cat /data/.local-workspace-token` 查看，公网/局域网暴露 `local` 模式请务必配合反向代理非回环 `Host` + `STUDIO_ALLOWED_ORIGINS` 或显式设置 `STUDIO_LOCAL_WORKSPACE_TOKEN`；默认单次请求体上限为 **120 MiB**、单张图片上限为 **32 MiB**、灵感分享单视频原始文件上限为 **88 MiB**）：

```text
http://localhost:8080/studio/
```

如需自定义端口、开放局域网绑定（`STUDIO_BIND_HOST=0.0.0.0`）、切换网关模式（`STUDIO_AUTH_MODE=gateway`）或多用户独立账号（`STUDIO_AUTH_MODE=standalone`），请复制 `deploy/quickstart/.env.quickstart.example` 为 `deploy/quickstart/.env.quickstart` 并编辑后**务必重建容器**使配置生效：

**Bash / Git Bash / Linux / macOS**：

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

## 方式三：本地源码一键启动或 Linux 单二进制包

源码运行前置依赖：**Node.js `>= 22.12.0`**（可选 **Go `1.26+`**，无 Go 时自动回退 Node 历史服务）；Linux 服务器免 Node.js 直接部署也可前往 [GitHub Releases](https://github.com/margetrp-hub/image-agent-studio/releases) 下载 `image-agent-studio-server-go-v<版本>-linux-{amd64,arm64}.tar.gz`。

```bash
npm ci
npm run dev:local

# 可选：在本地以独立多用户 + 管理后台（/admin.html）模式调试：
# Bash / Git Bash：
STUDIO_AUTH_MODE=standalone npm run dev:local
# PowerShell：
# $env:STUDIO_AUTH_MODE='standalone'; npm run dev:local
```

脚本会自动并行拉起 Go 本地后端（`127.0.0.1:8787`，无 Go 环境时自动回退至 Node 历史服务）与 Vite 前端开发服务，浏览器打开 `http://127.0.0.1:5173/studio.html` 即可开始调试。

---

## 方式四：已有 Sub2API / New API 网关（无管理后台轻量部署）

如果你已有现成的网关站点，且账号与额度统一由网关管理：

1. 复制根目录 `.env.example` 为 `.env`（改动第 1 段 Quick Start 参数）：

   ```env
   AI_GATEWAY_BASE_URL=https://你的网关域名
   STUDIO_GATEWAY_TYPE=sub2api   # 或 newapi
   # 若在本机浏览器通过 localhost:8080 访问，请同步放行本地 Origin（线上部署请填正式 HTTPS 域名）：
   STUDIO_ALLOWED_ORIGINS=http://localhost:8080,http://127.0.0.1:8080
   ```

2. 启动：

   ```bash
   docker compose up --build -d
   ```

3. 打开 `http://localhost:8080/studio/`，填自己的 API Key 即可使用。若不想自行编译前端，可直接从 Releases 下载 `image-agent-studio-lite-<版本>.tar.gz` 解压即用。

---

## 常用服务商填写速查表

| 常用类型 | 接口地址示例 | 默认生图模型 |
| :--- | :--- | :--- |
| **OpenAI 官方** | `https://api.openai.com/v1` | `gpt-image-2` |
| **Google Gemini** | `https://generativelanguage.googleapis.com` | `gemini-3.1-flash-image` |
| **xAI Grok** | `https://api.x.ai/v1` | `grok-imagine-image` |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `google/gemini-2.5-flash-image-preview` |
| **NewAPI / 聚合站** | `https://你的中转站域名`（可省略或保留 `/v1`） | `gpt-image-2` |
| **Sub2API** | `https://你的网关域名` | `gpt-image-2` |
| **自定义兼容接口** | 任意兼容 HTTP(S) 接口地址 | `gpt-image-2` |

---

## 常见上手排查（3 条够用）

1. **提示 `ORIGIN_NOT_ALLOWED`（HTTP 403）**
   - 原因：浏览器的访问域名/端口不在服务端的 `STUDIO_ALLOWED_ORIGINS` 白名单中。
   - 解决：把浏览器地址栏的 `协议://域名:端口`（例如 `http://192.168.1.10:8080`）加入 `.env` 的 `STUDIO_ALLOWED_ORIGINS`（逗号分隔）后重启服务。
2. **模型下拉框为空或同步失败**
   - 先确认是否填入了正确的接口根地址与 API Key；部分中转接口未开放 `/v1/models` 时，直接在「生图模型」输入框手填模型名也能正常生图。
3. **本机本地测试自建或内网接口提示地址被拒绝**
   - 默认服务端会拦截私网与 `localhost` 出站地址；仅在可信内网部署时，在环境变量加设 `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true`。
