# Apps Directory

`apps/` contains the active Go application runtimes for Image Agent Studio:

```text
apps/
  server-go/   Production-parity Go server core (SQLite WAL, auth, history, assets, SSE, billing & dispatch workers).
  desktop-go/  Zero-Electron Windows desktop client (CGO_ENABLED=0 + Edge WebView2) embedding the built frontend and Go engine.
```

Earlier exploration prototypes (`apps/web`, `apps/server`, `apps/desktop` Electron shell, `apps/miniapp`, and `apps/android`) have been retired. The active Web workstation lives under root `src/` (`studio.html`, `login.html`, `admin.html`).

## Boundaries

- `apps/server-go` owns identity, persistence, assets, SSE streams, encrypted per-user provider connections, and generation workers.
- `apps/desktop-go` embeds built frontend assets (`//go:embed all:dist`) and runs the local engine cleanly without Node or Electron.
- Shared theme tokens live under `packages/theme/`, and domain JSON Schemas live under `packages/contracts/`.
- See [Architecture](../docs/architecture-v1.md) and [Naming Lines](../docs/NAMING-LINES.md) for product and compatibility boundaries.
