# 参与贡献 Image Agent Studio

**[简体中文](./CONTRIBUTING.zh-CN.md)** · **[English](./CONTRIBUTING.md)**

感谢你帮助让 **Image Agent Studio** 更易于自托管、更安全稳定，并为创作者带来更顺畅的工作流体验！

## 环境要求

- **Node.js**：22+（`npm ci`）—— **纯前端 UI、i18n 文案、提示词预设与文档贡献仅需 Node.js**，无需安装 Go 工具链。
- **Go**：1.26+ *(仅修改 `apps/server-go` 与 `apps/desktop-go` 时需要；采用纯 Go `modernc.org/sqlite`，服务端静态构建无需 CGO)*
- **Docker** *(可选，用于单容器极简版与标准 Compose 验证)*

## 本地开发环境（一条命令启动）

在项目根目录同时启动纯 Go 本地引擎（`127.0.0.1:8787`，`local` 模式）与 Vite 开发服务器（`127.0.0.1:5173`）：

```bash
npm ci
npm run dev:local
```

随后打开 `http://127.0.0.1:5173/studio.html`。
若本机未安装 Go，`npm run dev:local` 会自动无缝回退到 Node 兼容历史服务，完全不影响前端与交互调试。

## 目录结构速览

| 路径 | 核心职责 |
| :--- | :--- |
| `src/` | React 工作台核心界面（`studio.jsx`、`CreationDesk.jsx`、`CanvasPlane.jsx`、`firstRunGuide.jsx`）、`i18n.js`、CSS 令牌与分层 |
| `src/studio/api/` & `src/gateway/` | 客户端鉴权/存储/资源缓存，OpenAI / Gemini / xAI / NewAPI / Sub2API 请求适配层 |
| `apps/server-go/` | 纯 Go (`CGO_ENABLED=0`) 生产服务端（`internal/production`、`sqliteauth` WAL、`netguard` SSRF 防护与 `studioengine`） |
| `apps/desktop-go/` | 纯 Go Edge WebView2 Windows 桌面启动器（`//go:embed` 内嵌编译前端） |
| `packages/` | 跨端协议契约（`packages/contracts`）与语义化主题令牌（`packages/theme`） |
| `deploy/` & [`scripts/`](./scripts/README.md) | Docker / Nginx / systemd 部署模板、发布打包脚本与全套静态/集成检查工具 |
| `docs/` | 中英双语新手向导、Docker/VPS 运维文档、CSS 层级规范及服务商适配器文档 |

## 测试与门禁检查

提交 PR 前，建议先跑无需浏览器的**快速校验套件**：

```bash
# 1. Go 服务端（18 个测试包）与桌面端（5 个测试包）单测及静态审查
# Bash / Zsh：
cd apps/server-go && go test -count=1 ./... && go vet ./... && cd ../desktop-go && go test -count=1 ./... && go vet ./... && cd ../..
# Windows PowerShell：
Push-Location apps/server-go; go test -count=1 ./...; go vet ./...; Pop-Location; npm run check:desktop:go

# 2. 快速无头静态与单元测试（无需下载 Chromium，仅需 Node.js）
npm run help         # 打印完整命令速查表
npm test             # 运行 72 项前端、架构、安全与运维单元测试（共 26 个测试文件，check:unit 别名）
npm run check:fast   # 全量构建 + 156 文件 AST 契约 + i18n/CSS/文档/边界 + 72 项单元测试
npm run check:docker # 校验 Docker Compose 配置与 Nginx 安全响应头

# 3. 完整 Playwright 浏览器回归套件（首次需 `npx playwright install --with-deps chromium`）
npm run check:local
```

## 新手友好切入点（Good First Issues）

如果你想完成首次 PR，可以从 [`good first issue`](https://github.com/margetrp-hub/image-agent-studio/labels/good%20first%20issue) 列表或以下低门槛方向入手（仅需 Node.js）：

- **提示词预设与双语文案（`src/studio/providers/presets.js`、`src/studio/i18n.js`）**：打磨中英文文案或新增高质量开箱示例（`npm run check:i18n` 自动核对中英字典 100% 对称）。
- **服务商元数据文档（`docs/adapters/README.md`）**：补充更多 OpenAI 兼容或视频中转渠道的模型预设说明（`npm run check:providers` 自动校对契约）。
- **组件 CSS 令牌收口（`docs/CSS-ARCHITECTURE.md`）**：消除 `@layer workbench` 内的历史 `!important` 覆盖并改用 `--studio-*` 语义令牌（`npm run check:css` 全盘审计 40 个样式表）。

## Windows Edge WebView2 常见排障

- **缺少 WebView2 运行时**：Windows 11 默认内置 Edge WebView2；纯净版 Windows 10 虚拟机运行 `Image-Agent-Studio-Desktop.exe` 前请先安装 Microsoft Edge WebView2 Evergreen 运行时。
- **`DataDir` 单实例互斥锁**：同一 `data/` 目录同一时间仅允许一个桌面端实例挂载（`Local\ImageAgentStudio_<hash16>` 互斥锁 + `.desktop-instance.pid`）。若提示目录占用，请关闭已打开窗口，或通过 `--data-dir` / 另一个便携目录启动。
- **无头环境验证**：在无桌面会话的 CI 或服务器虚机上，运行 `npm run package:desktop:go -- --windows-only --headless-check`（自动调用 `--headless-check` 安全核验内嵌前端与本地服务初始化）。

## 编码与安全红线

1. **双语零遗漏**：界面文案统一使用 `t('namespace.key', '中文默认文案')`，保持 `src/studio/i18n.js` 中 `zh-CN` 与 `en` 严格对齐。
2. **严守安全边界**：
   - `apps/server-go` 所有出站请求必须经由 `netguard`（`ValidateOutboundURL` + `NewSafeHTTPClient`），禁止直接调用未校验的 `http.DefaultClient`。
   - 严禁将真实 API Key 或访问令牌写入 `localStorage`、会话快照、历史记录或备份文件。
   - 严禁提交真实凭据、私有线上域名、`.env*` 或本地 `data/` 数据目录。
3. **契约与架构一致性**：调整架构边界、CSS 分层或适配器前请阅读 [architecture-v1.md](./docs/architecture-v1.md)、[CSS-ARCHITECTURE.md](./docs/CSS-ARCHITECTURE.md)、[NAMING-LINES.md](./docs/NAMING-LINES.md) 与 [3 步新增服务商指南](./docs/adapters/README.md)；打包纯网关轻量版可用 `npm run package:lite` 校验。

## 提交 PR 流程

1. Fork 本仓库并基于 `main` 创建特性分支。
2. 保持提交聚焦，说明改动目的与验证方式；如涉及界面或配置变更，请同步更新对应文档与截图。
3. 勾选 [PR 模板](./.github/PULL_REQUEST_TEMPLATE.md) 中的核对项并确认 CI 全部绿灯。
