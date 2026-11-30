# Windows 原生桌面端（Go + Edge WebView2）

[English](./WINDOWS-DESKTOP.md) | 简体中文

Image Agent Studio 从 `v1.0.34` 起采用纯 Go（`CGO_ENABLED=0`）原生 Windows 桌面应用，基于系统内置 Microsoft Edge WebView2（`go-webview2`）与内嵌 Go 生产引擎（`//go:embed all:dist`），不再依赖 Electron 或 Node 运行时。

## 它包含什么

- **原生桌面窗口**：通过 Edge WebView2 加载内嵌的前端工作站页面，支持 `Ctrl+Shift+D` 在本地离线引擎与远程服务器之间切换。
- **绿色便携模式**：在 `.exe` 同级新建 `data/` 文件夹或空文件 `portable.flag`，即可把配置、SQLite 数据库与 WebView2 缓存全部保存在便携目录。
- **内嵌 Go 服务核心**：默认优先监听 `127.0.0.1:18787..18799` 以保持浏览器本地状态连续性，并将工作区令牌安全持久至 `.desktop-workspace-token`；服务端严格强制 `LocalWorkspaceToken` 与单源 `AllowedOrigins` 校验，启动或缺少运行时直接弹出系统级错误框。
- **宿主机桥接隔离与懒启动**：WebView2 宿主桥接使用 32 字节随机 `hostNonce` 仅限闭包内调用，`getWorkspaceToken` / `openDataDir` 严格绑定本机回环 origin，远端模式隐藏本地路径并禁止脚本调用 `switchMode`；从 `--remote` 模式经 `Ctrl + Shift + D` 切回本机模式时会自动按需懒启动 Go 引擎。
- **多种模型接入**：支持在界面内配置官方 OpenAI、Google Gemini、xAI、OpenRouter、NewAPI / Sub2API 或自定义兼容接口，也支持 `--remote https://...`（拒绝包含用户名密码的 URL）直连远端工作台。

## 它不包含什么

- 不内置真实 API Key、账号池、计费后台或上游模型网关。
- 不随源码仓库提交 `.exe` 或大型私有素材包。

## 本地检查与打包

先安装构建前端所需的依赖并校验桌面端 Go 工程：

```bash
npm ci
npm run check:desktop
npm run check:desktop:go
```

在 Windows 上打包原生桌面应用与 Linux Go 服务端归档：

```bash
npm run package:desktop:go
```

产物输出至：

```text
release/desktop-go/
  image-agent-studio-desktop-go-v<版本>-windows-amd64.zip
  image-agent-studio-server-go-v<版本>-linux-amd64.tar.gz
  image-agent-studio-server-go-v<版本>-linux-arm64.tar.gz
```

`package:desktop:go` 会自动编译生产版前端并嵌入二进制、运行 `go vet` / `go test`、交叉编译后执行 `--headless-check` 自检（实测 `/studio-api/health`、`/studio-api/library` 与 `/studio-api/session` 401/200 令牌门禁），并生成 `.sha256` 校验文件。请勿将打包产物提交到 Git。
