# Windows 原生桌面端（Go + Edge WebView2）

Image Agent Studio 从 `v1.0.33` 起采用纯 Go（`CGO_ENABLED=0`）原生 Windows 桌面应用，基于系统内置 Microsoft Edge WebView2（`go-webview2`）与内嵌 Go 生产引擎（`//go:embed all:dist`），不再依赖 Electron 或 Node 运行时。

## 它包含什么

- **原生桌面窗口**：通过 Edge WebView2 加载内嵌的前端工作站页面，支持 `Ctrl+Shift+D` 在本地离线发动机与远程服务器之间切换。
- **内嵌 Go 服务核心**：保存用户账号、历史图库、生成任务状态、提示词与资产，兼容本地 SQLite WAL 数据存储。
- **独立用户数据目录**：数据默认写入可执行文件同级或系统用户数据目录，不污染源码仓库。
- **多种模型接入**：支持在界面内配置官方 OpenAI、Gemini、xAI、NewAPI / OneAPI 或自定义兼容接口，也支持绑定远端 Studio 服务器。

## 它不包含什么

- 不内置真实 API Key、账号池、计费后台或上游模型网关。
- 不随源码仓库提交 `.exe` 或大型私有素材包。

## 本地检查与打包

先安装构建前端所需的依赖并校验桌面端 Go 工程：

```bash
npm install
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
```

`package:desktop:go` 会自动编译生产版前端并嵌入二进制、运行 `go vet` / `go test`、交叉编译后执行 `--headless-check` 自检，并生成 `.sha256` 校验文件。请勿将打包产物提交到 Git。
