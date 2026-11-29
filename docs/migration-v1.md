# Image Agent Studio Migration Status

Since `v1.0.34`, Image Agent Studio runs primarily on the production-parity Go core (`apps/server-go` with pure-Go SQLite WAL) and pure-Go Edge WebView2 desktop client (`apps/desktop-go`), serving the single root Web workstation (`src/`). Legacy Node service scripts remain as upgrade compatibility wrappers, while earlier `apps/web` / Electron / mobile prototype directories have been retired.

Architecture definitions belong in [`architecture-v1.md`](./architecture-v1.md). This document records migration rules, completed phases, verification, and rollback boundaries.

## Rules

- Preserve data and public routes before renaming or moving implementations.
- Migrate one ownership area at a time and keep a verified rollback path.
- Keep provider adapters replaceable; never move provider-specific account-pool or billing rules into Studio domain code.
- Keep raw provider secrets out of browser durable storage and portable project/job/asset contracts.
- Do not remove legacy paths or JSON readers until imported records and assets reconcile.
- A build or unit test is not evidence of a production cutover.

## Current Baseline

The active release baseline (`v1.0.34+`) runs on:

- root `src/` workstation (`studio.html`, `login.html`, `admin.html`) with shared domain contracts under `packages/contracts`;
- pure-Go `apps/server-go` (`internal/production`, `internal/sqliteauth`, `internal/netguard`, `internal/httpapi`) backed by `modernc.org/sqlite` WAL, serving as the primary runtime (`studio-go-allinone`, `apps/desktop-go`, and `cmd/studio-server`);
- Node compatibility wrappers under `scripts/` (`image-agent-studio-history-service.mjs`) preserved for smooth upgrades of existing Docker / VPS / Lite deployments;
- earlier prototype directories (`apps/web`, Electron `apps/desktop`) have been retired cleanly.

## Phase Status

### 1. Contract and boundary definition: implemented

- Product, provider-adapter, plugin, and legacy naming lines are separated.
- Project, scene, shot, asset, job, event, lineage, prompt-revision, and provider-connection schemas exist.
- Image Agent Canvas remains a separate plugin repository.

Verification:

```bash
npm run check:contracts
npm run check:boundaries
npm run check:naming
```

### 2. Go domain & production server parity: implemented

- Full production server (`internal/production` + `internal/sqliteauth`) delivers authentication, PBKDF2-SHA256 user storage, AES-256-GCM encrypted provider connections, billing/CDK ledgers, SSE streaming, atomic session/history/job/backup storage, SSRF-hardened outbound transport (`netguard`), and image/edit/video workers.
- `go run ./cmd/studio-migrate` handles binary-asset SHA-256 deduplication and symlink-safe import with dry-run defaults.

### 3. Web workstation & desktop client: integrated & released

- Root `src/` serves the bilingual workstation (`zh-CN` / `en`), first-run onboarding guide, URL normalization, command palette, and infinite canvas.
- `apps/desktop-go` (`CGO_ENABLED=0`) embeds `dist` + `studioengine` into a zero-Node/zero-Electron Edge WebView2 application.

### 4. Production cutover & compatibility preservation

The pure-Go core is the default single-container (`studio-go-allinone`), local (`npm run dev:local`), and desktop (`apps/desktop-go`) runtime, while preserving Node compatibility services and legacy deployment wrappers so existing VPS/gateway installs upgrade without breaking persisted history or credentials.

## Compatibility to Preserve

- `/studio/` and existing `/studio-api/*` public routes;
- current data roots and Docker volumes;
- legacy environment aliases needed by existing installs;
- old history, session, job, library, and protected asset reads;
- previous systemd and script wrappers until operators complete migration.

Compatibility names are not allowed to become new product identities. See [`NAMING-LINES.md`](./NAMING-LINES.md).

## Data Migration Order

1. Snapshot the complete current data root and record its size and file counts.
2. Import users and identity mappings.
3. Import projects, sessions, history, and jobs with stable ownership.
4. Import provider connection metadata and re-encrypt credentials through an explicit key migration where required.
5. Hash and import assets, then reconcile every referenced digest.
6. Compare per-user counts and sample complete creative lineages.
7. Run read-only API checks before enabling writes.
8. Enable test traffic, then generation traffic, with the old runtime still available for rollback.

## Rollback

- Stop new writes before switching services.
- Keep the pre-migration data snapshot immutable.
- Keep the previous container/image and service definition available.
- If reconciliation or smoke tests fail, route traffic back to Node and restore only from a verified snapshot.
- Do not attempt an in-place downgrade after a database schema change without a tested reverse migration.

## Explicit Non-Commitments

This baseline (`v1.0.34+`) does not claim a Mini Program or Android native client, nor clustered multi-instance PostgreSQL failover. Multi-node deployments should retain explicit reverse-proxy sticky routing or backup snapshots before upgrades.
