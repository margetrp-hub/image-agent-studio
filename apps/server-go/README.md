# Go Studio Server (`v1.0.34+`)

`apps/server-go` is the pure-Go backend core (`CGO_ENABLED=0`, `modernc.org/sqlite` WAL) for Image Agent Studio. It runs independently from any provider gateway and enforces SSRF/DNS-pinning protection (`internal/netguard`) across every outbound route.

Legacy Node runtime scripts remain preserved for backward-compatible upgrades of existing Docker/VPS installs without altering user data layouts. Likewise, `internal/httpapi` (`STUDIO_RUNTIME_MODE=legacy-httpapi`) is feature-frozen for contract backward compatibility and scheduled for retirement in `v1.1.0` once all targets standardize on `internal/production`.

## Implemented Boundary

The current Go server includes:

- first-party users, sessions, registration, login, logout, credits/CDK ledgers, and admin user management backed by SQLite WAL (`internal/sqliteauth`);
- per-user project aggregates with story, scene, shot, prompt-constraint, and lifecycle validation;
- full session, history, backup/restore, community prompt, and generation-job endpoints (`internal/production`);
- durable queued job records, cancellation, sanitized dispatch plans, and continuation plans;
- authenticated SSE job streams with an initial snapshot, sequence replay, and heartbeat events;
- authenticated content-addressed asset upload, listing, SVG CSP sandbox headers, and reads;
- shared admin provider links that refer to server environment secrets;
- per-user provider connections with encrypted AES-256-GCM API-key or access-token envelopes;
- server-side model synchronization and execution across OpenAI-compatible, `/images/edits` (masks), native Gemini (`/v1beta`), xAI async video polling, and chat prompt reverse adapters;
- embedded `studioengine` powering `apps/desktop-go` (`go-webview2`) and single-container `studio-go-allinone` Docker deployments.

Explicitly out of scope:

- clustered multi-instance PostgreSQL repositories and distributed queue brokers;
- Mini Program and Android native client builds.

## Run

```bash
cd apps/server-go
go run ./cmd/studio-server
```

Default health URL:

```text
http://127.0.0.1:8788/studio-api/health
```

The Go server requires `STUDIO_MASTER_KEY` to enable per-user provider connections. It must encode exactly 32 bytes as Base64 or hex. Keep the same key and `STUDIO_MASTER_KEY_VERSION` for the lifetime of the encrypted records; losing the key makes those credentials unreadable.

## Project API

```text
GET    /studio-api/projects
POST   /studio-api/projects
GET    /studio-api/projects/{id}
PUT    /studio-api/projects/{id}
DELETE /studio-api/projects/{id}
```

`PUT` replaces the complete project aggregate. `PATCH` is intentionally unsupported so a partial payload cannot erase story, scenes, or shots. `DELETE` archives the project instead of removing its files.

Project, scene, and shot constraints are stored separately from immediate shot prompts. That gives later workflow execution a stable place to inherit subject, setting, composition, style, continuity, negative, and technical requirements.

## Assets

```text
GET  /studio-api/assets
POST /studio-api/assets
GET  /studio-api/assets/{sha256}
```

Uploads are limited by `STUDIO_ASSET_MAX_BYTES` and stored by SHA-256 digest. Identical content is deduplicated in the global asset store, while access is granted through a per-user asset reference.

The HTTP upload boundary accepts only `image/png`, `image/jpeg`, `image/webp`, `image/gif`, `image/avif`, `video/mp4`, `video/webm`, and `video/quicktime`. Missing or `application/octet-stream` types are detected from the first 512 bytes; values outside the allowlist are rejected. Authenticated reads return immutable private cache headers and `X-Content-Type-Options: nosniff`.

Variants and thumbnails are supported by the storage package, but no complete media-processing pipeline is claimed yet.

## Job Events

```text
GET /studio-api/generation-jobs/{id}/events
```

The SSE response begins with the current job snapshot. Sequenced events can be replayed with `Last-Event-ID` or `?after=`, and the server sends a heartbeat every 15 seconds. These events report Studio job state; they do not imply that an upstream provider exposes exact model progress.

Replay history is bounded in process memory. In default `internal/production` mode, Go runs background generation workers and persists active state into SQLite/files; in standalone `internal/httpapi` contract mode, job JSON records are persisted without background upstream workers.

## Provider Boundaries

There are two distinct server-side connection types:

- **Admin provider links** configure shared deployment accounts and refer to secrets held in environment variables.
- **Per-user provider connections** belong to one Studio user and store API keys or access tokens in AES-256-GCM envelopes protected by `STUDIO_MASTER_KEY`.

Admin links are filtered by `allowedRoles` before they are returned through `/studio-api/providers`. Their `/models` endpoint reads the named environment secret on the server.

Per-user endpoints:

```text
GET    /studio-api/provider-connections
POST   /studio-api/provider-connections
GET    /studio-api/provider-connections/{id}
PUT    /studio-api/provider-connections/{id}
DELETE /studio-api/provider-connections/{id}
GET    /studio-api/provider-connections/{id}/models
```

Public responses expose only configuration and `*Configured` flags. Ciphertext, raw keys, and access tokens are not returned. Encrypted credentials are bound to both the owning user and connection id before they can be decrypted.

Personal connections support server-side `/models` sync, sanitized generation dispatch planning, and the opt-in image execution route described below. Raw credentials remain server-side.

Personal model sync and execution reject `localhost`, `.localhost`, `metadata.google.internal`, and resolved private, loopback, link-local, multicast-link-local, or unspecified addresses by default. Set `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true` only when the deployment intentionally needs a private Provider endpoint. Pair this override with a trusted network and controlled provider configuration.

Provider types such as `newapi-compatible`, `sub2api-compatible`, `openai-compatible`, `xai-compatible`, and `gemini-compatible` are adapter identifiers. Image Agent Studio does not inherit their account, billing, pool, or routing semantics.

Native Gemini connections are deliberately separate from OpenAI-compatible connections:

- set the provider type to `gemini-compatible`;
- enter the service root, for example `https://generativelanguage.googleapis.com` or a compatible gateway root;
- model sync uses `GET /v1beta/models`;
- image generation uses `POST /v1beta/models/{model}:generateContent` with `responseModalities: ["TEXT", "IMAGE"]`;
- requests send both `Authorization: Bearer ...` and `X-Goog-Api-Key: ...` so official Gemini API keys and compatible gateways are supported.

Do not configure a native Gemini endpoint as `openai-compatible` merely because it also exposes a model list. That profile sends image requests through OpenAI routes and cannot reliably generate Gemini image models.

## Storage Layout (`internal/production` SQLite WAL + Legacy `internal/httpapi` JSON)

User workspaces use atomic per-user files alongside embedded SQLite WAL (`auth.sqlite`):

```text
{STUDIO_DATA_DIR}/
  auth.sqlite                        first-party accounts, sessions, billing/CDK & admin tables (WAL mode)
  studio-go/auth/                    legacy contract auth/session metadata
  studio-go/config/                  shared admin provider links
  studio-go/assets/                  content-addressed objects and manifests
  users/{sha256("studio:" + userId)}/
    session.json
    sessions/
    records.json
    jobs.json
    projects/{projectId}.json
    provider-connections.json
    assets.json
```

When invoked directly through the bare `internal/httpapi` contract router, those JSON files act as the persistence layout; in normal server and desktop deployments (`STUDIO_RUNTIME_MODE=production` or `STUDIO_AUTH_MODE=local|gateway|standalone`), SQLite WAL + `users/<userId>` serves as the active storage track while binaries remain content-addressed in the asset store.

## Dry-run Dispatch

```text
GET /studio-api/generation-jobs/{id}/dispatch-plan
```

This endpoint builds a sanitized OpenAI-compatible image request from an allowed shared provider link or the current user's enabled personal connection. It reports whether a server credential is configured, but never returns that credential and never sends the request upstream. A queued Go job is durable planning state, not proof that generation has started.

## Opt-in Legacy Contract Execution (`internal/httpapi`)

```text
POST /studio-api/generation-jobs/{id}/execute
```

When running the bare `internal/httpapi` contract router explicitly (`STUDIO_GO_EXECUTION_ENABLED=true`), this route dispatches a single-shot `/images/generations` call with server-held credentials, refuses redirects, limits response bytes, and writes Base64 images into content-addressed storage. For full queue workers, edits, video polling, Gemini/xAI adapters, and restart recovery, run the default `internal/production` runtime below (`STUDIO_RUNTIME_MODE=production` or `STUDIO_AUTH_MODE=local|gateway|standalone`).

## Production Runtime (`v1.0.34+`)

When `STUDIO_RUNTIME_MODE=production` or `STUDIO_AUTH_MODE` (`standalone` / `gateway` / `local`) is configured, `cmd/studio-server` boots `internal/production` with `internal/sqliteauth` (`modernc.org/sqlite` WAL, `CGO_ENABLED=0`):

- Direct SQLite (`auth.sqlite`) and `users/<uuid>` compatibility with existing Node deployments (PBKDF2-SHA256 user passwords, AES-256-GCM encrypted provider keys, billing/CDK ledgers, community prompts, and atomic JSON backups).
- Full background generation queue (OpenAI `/images/generations`, multipart `/images/edits` with masks, native Gemini, xAI, chat prompt reverse, async video polling, and SSE `/studio-api/generation-jobs/stream`).
- Exported via `studioengine` for embedding inside the native Windows Edge WebView2 desktop GUI (`apps/desktop-go`).

## Checks

From the repository root:

```bash
npm run check:server-go
npm run check:contracts
```

With Go installed:

```bash
cd apps/server-go
go test ./...
```

See [`docs/architecture-v1.md`](../../docs/architecture-v1.md) for the canonical architecture and [`docs/GO-SERVER-CORE.md`](../../docs/GO-SERVER-CORE.md) for the migration runbook.

Asset migration starts in report-only mode:

```bash
go run ./cmd/studio-migrate --source /old/studio-data
go run ./cmd/studio-migrate --source /old/studio-data --asset-root /new/assets --apply
```

The report maps legacy paths to digests and records missing, failed, imported, and deduplicated files. It does not alter user asset indexes because a filesystem directory name is not sufficient evidence of a current Studio user identity.
