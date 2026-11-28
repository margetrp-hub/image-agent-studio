# Client & Runtime Architecture

Image Agent Studio is an independent browser and desktop creation workstation backed by one shared Studio API.

The canonical service and domain architecture is [`architecture-v1.md`](./architecture-v1.md).

## Active Clients

### Web Workstation

The production Web workstation lives in root `src/` (`studio.html`, `login.html`, `admin.html`):

- quick generation, infinite canvas branching, and creative workflow views;
- prompt drafting, optimization helpers, references, and mask editing;
- history gallery, community inspiration, and template library with batched windowing;
- desktop and responsive mobile layouts.

### Pure Go Windows Desktop (`apps/desktop-go`)

The Windows desktop client (`apps/desktop-go`) compiles with `CGO_ENABLED=0` using system Microsoft Edge WebView2 (`go-webview2`). It embeds the built Web workstation assets (`//go:embed all:dist`) together with the Go local engine (`apps/server-go/studioengine`), requiring no Electron or Node runtime.

## Backend Service Ownership

All clients speak the same provider-neutral `/studio-api/*` contract served by `apps/server-go` (with `scripts/image-agent-studio-history-service.mjs` retained for legacy Node upgrade compatibility):

- identity, session, and per-user data isolation;
- SQLite WAL storage for accounts, billing, and CDK ledgers plus durable per-user history, jobs, and assets;
- SSE job streams and sanitized provider dispatch;
- encrypted per-user provider connections and model sync.

Clients never store raw upstream provider credentials in durable browser storage or bypass SSRF/redirect protections.

## Future Mobile Clients

Native mobile clients (such as Android or Mini Program companions) are out of scope for the current repository tree and have no placeholder directories here; if introduced later, they should consume the same `/studio-api/*` contract and `packages/theme/tokens.json` design tokens rather than duplicating web CSS or provider routing.

## Separate Codex Plugin

Image Agent Canvas is a separate Codex plugin repository; its MCP server, tldraw canvas, and Codex skills remain outside Image Agent Studio.

## Shared Sources

- Architecture and status: [`architecture-v1.md`](./architecture-v1.md)
- Go server core: [`GO-SERVER-CORE.md`](./GO-SERVER-CORE.md)
- Naming: [`NAMING-LINES.md`](./NAMING-LINES.md)
- Theme: [`THEME-ARCHITECTURE.md`](./THEME-ARCHITECTURE.md)
- Wire contracts: [`packages/contracts`](../packages/contracts/README.md)
