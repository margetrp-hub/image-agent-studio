# Contributing to Image Agent Studio

**[English](./CONTRIBUTING.md)** · **[简体中文](./CONTRIBUTING.zh-CN.md)**

Thank you for helping make **Image Agent Studio** easier to self-host, safer to run, and smoother for creators!

## Prerequisites

- **Node.js**: 22+ (`npm ci`) — sufficient on its own for UI, i18n, starter preset, and documentation contributions.
- **Go**: 1.26+ *(optional for frontend-only contributors; required for `apps/server-go` and `apps/desktop-go` changes — pure-Go SQLite via `modernc.org/sqlite`, no CGO required for server builds)*
- **Docker** (optional, for quickstart container & compose verification)

## Local Development (Recommended 1-Command Setup)

Start both the pure-Go backend (`127.0.0.1:8787`, local mode) and Vite frontend (`127.0.0.1:5173`) together:

```bash
npm ci
npm run dev:local
```

Then open `http://127.0.0.1:5173/studio.html`.
If Go is not installed on your machine, `npm run dev:local` automatically falls back to the Node compatibility service.

## Codebase Map

| Path | Responsibility |
| :--- | :--- |
| `src/` | Root React workstation UI (`studio.jsx`, `CreationDesk.jsx`, `CanvasPlane.jsx`, `firstRunGuide.jsx`), `i18n.js`, CSS tokens & layers |
| `src/studio/api/` & `src/gateway/` | Gateway client helpers, auth/session storage, asset cache, and OpenAI / Gemini / xAI / NewAPI / Sub2API request adapters |
| `apps/server-go/` | Pure-Go (`CGO_ENABLED=0`) production HTTP/SSE server (`internal/production`), SQLite WAL store (`internal/sqliteauth`), SSRF guard (`internal/netguard`), and `studioengine` |
| `apps/desktop-go/` | Pure-Go Edge WebView2 (`go-webview2`) Windows desktop launcher embedding `dist/` via `//go:embed` |
| `packages/` | Shared contracts (`packages/contracts`) and semantic theme tokens (`packages/theme`) |
| `deploy/` & [`scripts/`](./scripts/README.md) | Docker/Nginx/systemd templates, release packaging (`package-desktop-go.mjs`, `npm run package:lite`), and 5 verification/ops categories |
| `docs/` | Bilingual user & operator guides (`QUICKSTART*`, `DOCKER*`, `DEPLOY*`, `OPERATIONS*`, `WINDOWS-DESKTOP*`, `CSS-ARCHITECTURE.md`, `adapters/`) |

## Running Checks & Tests

Before submitting a Pull Request, verify your changes locally. For rapid iteration, start with the **fast checks (no Chromium required)**:

```bash
# 1. Go server (18 tested packages) & desktop (5 tested packages) tests + static analysis + headless desktop smoke
# Bash / Zsh:
cd apps/server-go && go test -count=1 ./... && go vet ./... && cd ../desktop-go && go test -count=1 ./... && go vet ./... && cd ../..
# PowerShell (Windows):
# Push-Location apps/server-go; go test -count=1 ./...; go vet ./...; Pop-Location; Push-Location apps/desktop-go; go test -count=1 ./...; go vet ./...; Pop-Location

# Optional: package and verify Windows desktop executable headlessly without launching WebView2 UI
npm run package:desktop:go -- --windows-only --headless-check

# 2. Fast headless checks (no browser download needed)
npm run help         # Print categorized developer & ops command cheat sheet
npm test             # Run 72 frontend, architecture, security & ops unit tests across 26 test files (alias of check:unit)
npm run check:fast   # Build + studio-build + 156-file AST + i18n/CSS/docs/contracts + 72 unit tests
npm run check:docker # Validate Docker Compose config & Nginx security headers

# 3. Full pre-release browser & persistence suite
# Requires Playwright Chromium (install once via `npx playwright install --with-deps chromium`)
npm run check:local
```

## Good First Issues & Starter Areas

Looking for an approachable first contribution? Browse open [`good first issue`](https://github.com/margetrp-hub/image-agent-studio/labels/good%20first%20issue) tickets or pick one of these low-barrier areas (Node.js only):

- **Starter prompt presets & i18n copy (`src/studio/providers/presets.js`, `src/studio/i18n.js`)**: Improve English/Chinese phrasing or add curated starter prompts (`npm run check:i18n` validates 100% key symmetry automatically).
- **Provider adapter metadata (`docs/adapters/README.md`)**: Document or extend capability defaults for emerging OpenAI-compatible or video relays (`npm run check:providers` verifies contracts).
- **Component CSS token cleanup (`docs/CSS-ARCHITECTURE.md`)**: Replace legacy overrides inside `@layer workbench` with semantic `--studio-*` tokens (`npm run check:css` verifies zero unlayered leaks across all 40 workstation stylesheets).

## Windows Edge WebView2 Troubleshooting

- **Missing WebView2 Runtime**: Windows 11 includes Edge WebView2 by default; on clean Windows 10 VMs, install the Evergreen WebView2 Runtime before launching `Image-Agent-Studio-Desktop.exe`.
- **`DataDir` Single-Instance Lock**: Only one desktop instance can own a given `data/` folder at a time (`Local\ImageAgentStudio_<hash16>` mutex + `.desktop-instance.pid`). Close any existing window or point `--data-dir` / a second portable folder elsewhere.
- **Headless CI / VM Verification**: On headless servers without a GPU session, run `npm run package:desktop:go -- --windows-only --headless-check` (invokes `--headless-check` to test the embedded frontend and config load safely).

## Coding & Documentation Guidelines

1. **Bilingual completeness**: User-facing strings must use `t('namespace.key', '中文默认文案')` and keep `zh-CN` and `en` dictionaries in `src/studio/i18n.js` strictly symmetric (`npm run check:i18n` enforces this).
2. **Security boundaries**:
   - Outbound provider requests in `apps/server-go` must go through `netguard` (`ValidateOutboundURL` + `NewSafeHTTPClient`). Never re-introduce unvalidated `http.DefaultClient` calls or fallback proxies.
   - Never persist raw API keys or tokens into `localStorage`, `records.json`, `session.json`, `jobs.json`, or backups.
   - Never commit real credentials, private deployment domains, `.env`, `data/`, or built executables.
3. **Architecture boundaries, CSS & provider adapters**: Read [docs/architecture-v1.md](./docs/architecture-v1.md), [docs/CSS-ARCHITECTURE.md](./docs/CSS-ARCHITECTURE.md), [docs/NAMING-LINES.md](./docs/NAMING-LINES.md), and the 3-step developer guide in [docs/adapters/README.md](./docs/adapters/README.md) before altering CSS layers, provider adapters, or public copy. Use `npm run package:lite` to verify gateway-only Lite builds.

## Pull Request Process

1. Fork the repository and create a branch from `main`.
2. Make focused changes with clear commit messages.
3. Update documentation or screenshots if UX or configuration changed.
4. Fill out the [Pull Request Template](./.github/PULL_REQUEST_TEMPLATE.md) checklist and verify CI is green.
