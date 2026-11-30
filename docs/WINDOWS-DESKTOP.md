# Windows Desktop Client (Pure Go + Edge WebView2)

English | [简体中文](./WINDOWS-DESKTOP.zh-CN.md)

Since `v1.0.34`, the Windows desktop application (`apps/desktop-go`) is built with pure Go (`CGO_ENABLED=0`), Microsoft Edge WebView2 (`go-webview2`), and an embedded Go workstation engine (`//go:embed all:dist`). No Electron or Node.js runtime is required on the end user's machine.

## Key Capabilities

- **Zero-dependency single executable**: Starts an isolated loopback Go production server (`http://127.0.0.1:18787` by default, stepping up automatically if busy) with `LocalWorkspaceToken` and single-origin CORS enforcement persisted cleanly in `data/.desktop-workspace-token`.
- **Portable Mode**: Place an empty `portable.flag` file or a `data/` directory beside `Image-Agent-Studio-Desktop.exe` to keep all configuration, SQLite history, assets, and WebView2 cache completely portable (e.g., on a USB drive).
- **Isolated Host Bridge & Lazy Local Switch (`Ctrl + Shift + D`)**: Switch seamlessly between your offline local Go workstation and a remote Studio URL (`--remote https://...` rejects embedded userinfo). When switching from `--remote` back to Local mode via `Ctrl + Shift + D`, the embedded Go engine starts lazily on demand; WebView2 host bridge calls are authenticated with a per-launch CSPRNG `hostNonce`, remote pages never see `dataDir` or workspace tokens, and `window.studioDesktop` does not expose `switchMode` to untrusted scripts.
- **Native Error Dialogs**: Missing WebView2 runtimes or startup errors open a native Windows dialog with remediation steps instead of exiting silently.

## Building & Self-Testing from Source

Prerequisites: Node.js 22+ and Go 1.26+.

```bash
npm ci
npm run check:desktop
npm run check:desktop:go

# Build release archives (Windows desktop zip + Linux amd64/arm64 server tarballs + SHA256)
npm run package:desktop:go
# Optional split targets for CI / cross-builds:
# node scripts/package-desktop-go.mjs --windows-only
# node scripts/package-desktop-go.mjs --skip-windows
```

Artifacts are written to `release/desktop-go/`:
- `image-agent-studio-desktop-go-v<version>-windows-amd64.zip`
- `image-agent-studio-server-go-v<version>-linux-amd64.tar.gz`
- `image-agent-studio-server-go-v<version>-linux-arm64.tar.gz`

Before packaging, `package:desktop:go` builds the production UI bundle, embeds it via `//go:embed all:dist`, runs `go test`/`go vet`, and executes `--headless-check` against the built binary to verify `/studio-api/health`, `/studio-api/library`, `/studio-api/session` (both unauthenticated 401 and token-authorized 200), and `/studio.html`.
