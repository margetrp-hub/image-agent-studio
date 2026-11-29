# Image Agent Studio — Go 原生桌面客户端 (`apps/desktop-go`)

基于纯 Go（`CGO_ENABLED=0`，无 Electron、无 Node 运行时依赖）构建的 Windows 原生桌面客户端，底层通过 `github.com/jchv/go-webview2` 驱动系统内置 Microsoft Edge WebView2 渲染最新前端界面，并在应用内直接嵌合完整版 Go 生产服务端 (`apps/server-go/internal/production`) 与前端静态资源 (`//go:embed all:dist`)。

## 核心特性

- **双模式一键切换**：按下 `Ctrl+Shift+D` 呼出桌面模式面板，在以下两套运行模式间随时切换（配置持久化至 `%APPDATA%\ImageAgentStudio\desktop-config.json`）：
  1. **本机零依赖独立工作站（`local`）**：自动在 `127.0.0.1` 随用随起内嵌全量 Go 服务端，历史记录与生成的图像/视频资产持久化至 `%LOCALAPPDATA%\ImageAgentStudio\data`。
  2. **直连远端 Studio 服务器（`remote`）**：直连你的在线服务器（如 `https://studio.example.com/studio/`）。
- **绿色便携**：所有前端包与服务端逻辑编译打包进单一无黑框原生可执行文件 `Image-Agent-Studio-Desktop.exe`；在同级放置 `data/` 文件夹或 `portable.flag` 即自动进入绿色便携模式。
- **原生 Bridge**：仅在可信本机回环页及已绑定远端 Origin 注入 `window.studioDesktop`，严格限制为读取桌面端版本、切换运行模式或打开本地工作区目录。

## 命令行参数

- `--remote <url>`：直接以远端连接模式打开指定 Studio 地址（不启动本地引擎）
- `--data-dir <dir>`：指定本地工作站数据存储目录
- `--port <port>`：固定本地内嵌 Go 服务监听端口（默认优先探测 `18787..18799`）
- `--headless-check`：无窗口模式启动内嵌引擎并自检 `/studio-api/health`、`/studio-api/library` 与 `studio.html`，返回 JSON 状态摘要后退出（用于 CI 与发版自动验收）

## 构建与打包

在仓库根目录执行：

```bash
npm run package:desktop:go
```

产出目录位于 `release/desktop-go/`，同时生成 `image-agent-studio-desktop-go-v<version>-windows-amd64.zip` 与 Linux 服务端二进制（`image-agent-studio-server-go-v<version>-linux-amd64.tar.gz`、`image-agent-studio-server-go-v<version>-linux-arm64.tar.gz`）及其 `.sha256` 校验文件。
