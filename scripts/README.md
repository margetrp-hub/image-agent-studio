# `scripts/` Directory Guide

Scripts in this directory are organized into five categories. Prefer npm script entrypoints (`npm run help` prints the full quick-reference).

## 1. Local Dev & Subpath Builds
- `dev-local.mjs`: One-command local launcher starting Go (`apps/server-go`) or fallback Node backend + Vite dev server.
- `build-studio.mjs`: Builds the workstation under `STUDIO_BASE_PATH=/studio/` for subpath deployments.
- `help.mjs`: Prints the developer & operator command cheat sheet (`npm run help`).

## 2. Static Contracts & Unit Gate (`npm run check:fast`)
- `check-frontend-symbols.mjs`, `check-i18n-keys.mjs`, `check-css-cascade-map.mjs`, `check-ui-foundation.mjs`, `check-theme-contract.mjs`, `check-workflow-storyboard.mjs`: AST symbol & domain prop-contract checks (`CreationDesk` 5-group, `GalleryWorkspacePanel` 4-group + `t`, `CanvasPlane` 6-bundle, `useDeskPanelProps`), strict `zh-CN`/`en` key & bare-Chinese guards, explicit 6-`@layer` CSS cascade gates, Radix/token & storyboard checks.
- `check-architecture-boundaries.mjs`, `check-naming-boundaries.mjs`, `check-error-catalog.mjs`: Cross-layer separation & naming rules.
- `check-provider-*.mjs`, `check-xai-provider-contract.mjs`, `check-model-sync-contract.mjs`, `check-generation-executor-contract.mjs`, `check-service-config-contract.mjs`, `check-server-go-contract.mjs`, `check-standalone-*.mjs`, `check-platform-providers.mjs`: Protocol & backend parity contracts.
- `check-deploy-config.mjs`, `check-docker-compose.mjs`, `check-repo-clean.mjs`, `check-env-contract.mjs`, `check-doc-encoding.mjs`, `check-source-encoding.mjs`, `check-html-entrypoints.mjs`, `check-public-data.mjs`, `check-studio-build-base.mjs`, `check-desktop-package.mjs`, `check-release-packages.mjs`, `check-workspace-performance.mjs`, `audit-release-readiness.mjs`: Deployment, encoding/doc link & anchor checks, AST-based clean-repo & declared-dependency parity (`src/`, `scripts/`, `packages/`), and bundle-budget gates.

## 3. End-to-End & Playwright Browser Smokes (`npm run check:local`)
- `smoke-*.mjs`: End-to-end persistence, gateway auth, backup/restore, SQLite integrity, route dispatch, modal flows, queue recovery, composer layout, language switch, canvas performance, and Docker runtime checks.

## 4. Packaging & Release Publishing
- `package-desktop-go.mjs`: Cross-compiles Go server (`linux/amd64`, `linux/arm64`) and Windows Edge WebView2 desktop (`--windows-only`, `--skip-windows`, `--headless-check`).
- `package-release.mjs`: Creates `image-agent-studio-core-update-*.zip` and `image-agent-studio-service-update-*.zip`.
- `package-lite.mjs` & `publish-lite.mjs`: Builds and publishes gateway-only `image-agent-studio-lite-*.tar.gz` without `admin.html`.

## 5. Operations & Maintenance
- `ops-env.mjs`, `ops-backup.mjs`, `ops-restore.mjs`, `ops-self-check.mjs`, `ops-upgrade.mjs`: Shared env/endpoint probing (`.env` / `.env.quickstart` with inline `#` comment stripping, `127.0.0.1:8080` → `8787` fallback, subpath-aware `STUDIO_BASE_PATH` checks), backup, restore, health check, and Docker Compose upgrade helpers (`npm run ops:self-check:quickstart` & `npm run ops:upgrade:quickstart`).
- `create-standalone-admin.mjs`: CLI bootstrapper for standalone administrator accounts.
- `prepare-image-library.mjs`, `localize-inspiration-assets.mjs`, `generate-*.mjs`, `check-inspiration-sources.mjs`: Asset & inspiration catalog curation utilities.
