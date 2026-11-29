# Windows Desktop Client (Pure Go + Edge WebView2)

Since `v1.0.33`, the Windows desktop application (`apps/desktop-go`) is built with pure Go (`CGO_ENABLED=0`), Microsoft Edge WebView2 (`go-webview2`), and an embedded Go workstation engine (`//go:embed all:dist`). No Electron or Node.js runtime is required on the end user's machine.

## Key Capabilities

- **Zero-dependency single executable**: Starts an isolated loopback Go production server (`http://127.0.0.1:18787` by default, stepping up automatically if busy) and persists the workspace token cleanly in `data/.desktop-workspace-token`.
- **Portable Mode**: Place an empty `portable.flag` file or a `data/` directory beside `Image-Agent-Studio-Desktop.exe` to keep all configuration, SQLite history, assets, and WebView2 cache completely portable (e.g., on a USB drive).
- **Local / Remote Switcher (`Ctrl + Shift + D`)**: Switch seamlessly between your offline local Go workstation and any self-hosted remote Studio URL (`--remote https://...` also skips starting the local engine).
- **Native Error Dialogs**: Missing WebView2 runtimes or startup errors open a native Windows dialog with remediation steps instead of exiting silently.

## Building & Self-Testing from Source

Prerequisites: Node.js 22+ and Go 1.26+.

```bash
npm ci
npm run check:desktop
npm run check:desktop:go

# Build release archives (Windows desktop zip + Linux server tarball + SHA256)
npm run package:desktop:go
```

Artifacts are written to `release/desktop-go/`:
- `image-agent-studio-desktop-go-v<version>-windows-amd64.zip`
- `image-agent-studio-server-go-v<version>-linux-amd64.tar.gz`

Before packaging, `package:desktop:go` builds the production UI bundle, embeds it via `//go:embed all:dist`, runs `go test`/`go vet`, and executes `--headless-check` against the built binary to verify `/studio-api/health`, `/studio-api/library`, and `/studio.html`.
