# Image Agent Studio Architecture

This is the canonical architecture document for Image Agent Studio. Other READMEs should link here instead of defining a second product or service boundary.

## Product Boundary

Image Agent Studio is an independent creation workstation for image and video workflows. It keeps briefs, prompts, references, projects, visual branches, task state, history, and durable assets in one workspace.

The default deployment delegates credentials, accounts, quota and billing to a configured Sub2API or New API gateway. Studio owns creation tasks, history and private assets; it does not construct a user database, credit ledger or admin console in this mode. API-key entry scopes a workspace to a verified key; optional account entry scopes it to a gateway-verified identity. Existing Studio-owned accounts and the optional credit ledger remain available only through explicit standalone configuration for migration compatibility. OpenAI-compatible APIs and other integrations retain their existing provider adapters.

Image Agent Canvas is a separate Codex plugin and a separate repository. This repository does not own its MCP server, tldraw runtime, Codex plugin manifest, or project-level plugin storage. The two products may exchange stable assets and prompt/workflow contracts later, but neither is packaged inside the other.

## Current Delivery Status

Since `v1.0.34`, the Go server core and pure-Go Windows desktop client have reached production parity while preserving compatibility paths for upgrades:

### Production Go server & compatibility runtime

- `apps/server-go` implements the production server core (`CGO_ENABLED=0` with `modernc.org/sqlite` WAL): local and gateway authentication, PBKDF2-SHA256 user accounts, AES-256-GCM provider credential envelopes, billing/CDK ledgers, sessions, history, queued jobs, SSE streams, SHA-256 content-addressed assets, SSRF/DNS-pinned personal provider model sync, and image/edit/video execution workers.
- `scripts/image-agent-studio-history-service.mjs` (and the thin `image-sub2api-studio-history-service.mjs` wrapper) remain available for existing Node/PM2/Docker upgrade paths without altering user data layouts.
- Root `src/` (`studio.html`, `login.html`, `admin.html`) is the single active Web workstation UI. Default gateway mode (`STUDIO_AUTH_MODE=gateway`) omits user registration and admin billing UI, while explicit standalone mode enables Studio-owned accounts and SQLite storage.

### Pure Go Windows desktop (`apps/desktop-go`)

- `apps/desktop-go` embeds built frontend assets (`//go:embed all:dist`) and `apps/server-go/studioengine` inside a single `CGO_ENABLED=0` Edge WebView2 (`go-webview2`) executable (`Ctrl+Shift+D` toggles local offline mode vs. remote Studio server).
- The legacy Electron shell (`apps/desktop`) and early client prototype directories have been retired.
- Shared domain JSON Schemas live under `packages/contracts`, and cross-surface semantic tokens live under `packages/theme`.

## Runtime Shape

```text
Web or desktop client
  -> Studio API (/studio-api/*)
     -> auth and per-user scope
     -> projects, sessions, history, jobs
     -> content-addressed assets
     -> provider adapter registry
        -> official or compatible provider endpoint

Image Agent Canvas (separate repository)
  -> its own Codex plugin and MCP lifecycle
  -> optional future exchange through stable Studio contracts
```

The target is one Studio API contract across web and desktop. Mobile clients may use the same contract later, but they are not part of the current delivery promise.

## Ownership

### Web

The browser owns interaction and presentation:

- project, scene, and shot navigation;
- prompt composition and continuity controls;
- reference and canvas presentation;
- provider/model selection from normalized capability data;
- task progress, recovery, and error presentation;
- local caching of non-secret preferences and reload state.

The browser does not own raw server-managed credentials, durable job execution, account pools, billing, or upstream retry policy.

Frontend shell boundaries follow explicit domain-grouped prop contracts (`src/studio/state/deskPropsContract.js` & `src/studio/hooks/useDeskPanelProps.js`) validated by static two-level AST checks (`scripts/check-frontend-symbols.mjs`): `CreationDesk` receives five orthogonal bundles (`sessionState`, `libraryState`, `providerState`, `onboardingState`, `deskActions`), `GalleryWorkspacePanel` receives four domain bundles (`viewState`, `catalogState`, `historyState`, `galleryActions`) plus translator scalar `t`, `CanvasPlane` aligns its six domain bundles (`viewportState`, `graphState`, `editorState`, `generationState`, `previewState`, `nodeActions`) with `buildDeskPanelProps`, and `buildDeskPanelProps` validates its `derived` bundle statically alongside React JSX spread checks across panel boundaries.

### Studio API and Go migration core

The service boundary owns protected and durable operations:

- user identity and authorization scope;
- project, session, history, and job persistence;
- provider credential custody;
- platform model publication, authoritative pricing, credit reservation and refund records;
- server-side model synchronization and dispatch planning;
- content-addressed asset ingestion and access checks;
- job events, cancellation, and eventual queue execution;
- backup, restore, migrations, and operational diagnostics.

The `apps/server-go` production core implements full parity for these endpoints and security boundaries (while Node `scripts/studio-service` stays preserved for existing compatibility upgrades).

### Provider adapters

Adapters translate Studio-neutral requests into provider-specific routes, parameters, authentication, and result normalization. Provider-specific rules belong in adapter code and tests, not in the project model or main UI shell.

The Studio user account remains independent from any linked NewAPI, Sub2API, xAI-compatible, or OpenAI-compatible account.

## Creative Domain

### Project

A project is the ownership and persistence boundary for a body of creative work. It contains:

- name, description, lifecycle, and timestamps;
- optional story document and story beats;
- ordered scenes;
- ordered image or video shots;
- project-level prompt constraints.

Projects move through `draft`, `active`, and `archived`. The current delete endpoint archives a project. Full updates use `PUT`; partial `PATCH` is rejected so omitted story, scene, or shot fields cannot silently erase the aggregate.

### Scene and shot

A scene groups related shots and carries its own creative constraints. A shot records intent, immediate prompt, media type, status, duration for video, and reference asset ids.

Constraint inheritance is additive and explicit:

```text
project constraints
  -> scene constraints
     -> shot constraints
        + immediate change request
        -> generation prompt or continuation plan
```

Stable constraints such as subject identity, setting, composition, style, lighting, camera, continuity rules, negative requirements, and technical requirements should not be flattened into an opaque prompt string too early.

### Workflow Continuation

Visual lineage is a data relationship, not only a canvas line. A continuation keeps:

- the original direction;
- the parent result and submitted prompt;
- the new change request;
- inherited project/scene/shot constraints;
- a lineage edge between source and result.

The portable request metadata stores that ordered branch history in `workflow.lineage`. Each new image or video continuation appends its parent/child step without replacing the project, scene, or shot constraints described above.

This supports `#1 -> #2 -> #3` image branches and the same pattern for video scenes. The current Go continuation endpoint builds a sanitized next-step plan; it does not yet execute the next generation.

## Provider and Secret Boundary

Both `apps/server-go/internal/sqliteauth` (backed by pure-Go SQLite WAL) and the Node compatibility runtime support administrator-managed platform suppliers and per-user provider connections with compatible encryption envelopes (`STUDIO_MASTER_KEY`).

### Platform suppliers in the compatibility runtime

`scripts/studio-service/platformProviders.js` owns encrypted supplier configuration and discovered model metadata in `studio_platform_providers`. Model prices are integer credits for image output, image-edit output, or one video task. Client requests identify the platform supplier and model, while the service resolves credentials, invocation adapters and charge amounts. Model discovery does not publish new models automatically.

The job worker records the chosen price in a credit reservation before dispatch. Duplicate identifiers cannot spend the same reservation twice. Confirmed failure refunds derive from the original ledger entry; ambiguous upstream outcomes remain available for reconciliation. Personal Key and linked-account requests do not consume platform credits. Platform access is disabled when credits are disabled.

Operational policies remain in `studio_settings`; master keys, network access policy, storage locations and runtime limits stay in deployment configuration. See [configuration ownership](./OPERATIONS.md#1-configuration-ownership-admin-ui-vs-environment-variables).

### Shared admin links

An administrator can expose a shared provider link to allowed Studio roles. The link stores a reference to a server environment secret rather than returning that secret to clients.

Shared links can be used by the Go generation-job `dispatch-plan` when the current Studio role is allowed. The endpoint builds and returns a sanitized request plan; it does not dispatch it.

### Per-user connections

A Studio user can own a provider connection. Its API key or access token is encrypted with AES-256-GCM using `STUDIO_MASTER_KEY`, and the encrypted payload is bound to both the user id and connection id. Public API responses include configuration and `APIKeyConfigured` / `AccessTokenConfigured` flags only.

Personal connections support server-side model synchronization, sanitized generation dispatch planning, and the same opt-in Go image executor when execution is enabled.

Operational requirements:

- `STUDIO_MASTER_KEY` must decode to exactly 32 bytes;
- `STUDIO_MASTER_KEY_VERSION` identifies the active key version;
- the key must be backed up separately from application data;
- losing the key makes encrypted provider credentials unreadable;
- rotating keys requires an explicit decrypt-and-re-encrypt migration;
- raw secrets must not appear in browser durable storage, project JSON, job payloads, asset metadata, logs, or backups.

Personal Provider outbound requests, including model synchronization and image execution, treat Provider URLs as a network security boundary. The service resolves and pins the target address, rejects DNS changes while dialing, rejects mixed public/private answers, ignores environment proxies, and does not follow redirects. By default it rejects `localhost`, `.localhost`, `metadata.google.internal`, and hostnames that resolve to private, loopback, link-local, multicast-link-local, or unspecified addresses. A deployment may set `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true` to allow an intentional private Provider endpoint; this is an operator-controlled exception, not the default.

Encryption at rest does not make an arbitrary provider URL trustworthy. Server-side URL validation, outbound network policy, audit logging, and provider allowlists remain separate operational concerns.

## Assets

The Go asset store addresses original content by SHA-256 digest:

```text
upload bytes
  -> validate size and metadata
  -> compute digest
  -> deduplicate identical content
  -> persist blob and metadata
  -> attach per-user access reference
```

Authenticated reads verify that the current user owns a reference to the digest. Stable digest URLs allow long-lived private caching without coupling a project to a physical filesystem path.

The upload API accepts up to `120 MiB` (`STUDIO_MAX_BODY_BYTES=125829120`) across `image/png`, `image/jpeg`, `image/webp`, `image/gif`, `image/avif`, `video/mp4` (strict `ftyp` `boxSize >= 16` and video-brand allowlist rejecting still-image ISOBMFF brands), `video/webm` (`webm` EBML DocType), and `video/quicktime`. Missing or generic `application/octet-stream` values are detected from the first 512 bytes; other MIME values and mismatched content types are rejected. Asset responses set `X-Content-Type-Options: nosniff` as well as private immutable cache headers.

Variants and thumbnails are related to the original digest. The storage package supports those relationships, but the repository does not yet claim a complete thumbnail generation or media transformation service.

Large image and video bytes remain in filesystem or future object storage. Project and database records store ids, digests, ownership, dimensions, media types, and relationships rather than embedding large base64 payloads.

## Job State and SSE

Generation jobs are durable user-scoped records. The default pure-Go `internal/production` runtime natively executes production text-to-image, image edits (`/v1/images/edits`), multi-protocol async video jobs, cancellation, SSE streaming, workflow continuation planning, and startup crash reconciliation (including `refundPending` credit reconciliation on `canceled`, `failed`, and `unknown` jobs). The isolated `STUDIO_RUNTIME_MODE=legacy-httpapi` path remains strictly for v1.x JSON store backward compatibility.

The event stream is:

```text
GET /studio-api/generation-jobs/{jobId}/events
```

Behavior:

- sends the current job as a `snapshot` event;
- replays buffered sequenced events after `Last-Event-ID` or `?after=`;
- publishes Studio job events such as `queued`;
- sends a heartbeat every 15 seconds;
- partitions subscriptions by user and job.

SSE reports what Studio knows. When a provider exposes no numeric progress, the UI must present stage and elapsed time without inventing a percentage. A heartbeat means the connection is alive, not that the upstream model has advanced.

The replay buffer is bounded process memory. It does not survive a Go service restart; the JSON job record is durable, but the event history is not.

On browser reload or project change, the workstation requests jobs for that project only and restores its latest saved job. Completed jobs reload their protected result assets through authenticated requests and render local Blob URLs; results from another project are not reused.

## Persistence

### Production WAL SQLite & user workspace storage

Production persistence combines SQLite WAL (`auth.sqlite` via `modernc.org/sqlite` in `internal/sqliteauth`, separating `closeMu` lifecycle locking from `writeMu` serialization so concurrent `readDB` `query_only(1)` reads never block behind writers) with atomic `0o600` per-user workspace files and content-addressed media assets (`internal/secrets` AES-256-GCM key vault primitives shared for credential encryption):

```text
{STUDIO_DATA_DIR}/
  auth.sqlite                        WAL-mode users, sessions, billing/CDK ledgers & encrypted provider connections
  studio-go/auth/                    legacy-httpapi compatibility metadata (when enabled)
  studio-go/config/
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

This single-node layout pairs durable transactional accounts/billing in SQLite WAL with inspectable per-user creative artifacts; external clustered databases are outside the current single-node scope.

### Repository target

Domain and HTTP contracts must stay independent from the storage engine:

```text
HTTP/domain services
  -> repository interfaces
     -> JSON compatibility repository
     -> SQLite repository
     -> PostgreSQL repository

asset metadata repository
  -> filesystem blob store
  -> optional object store
```

- SQLite is the target for desktop and small single-node installations.
- PostgreSQL is the target for multi-user server deployments, transactions, indexes, and concurrent workers.
- Binary assets remain content-addressed outside ordinary relational rows.
- JSON import remains available until existing projects, jobs, history, provider connections, and asset references have been migrated and verified.

No production cutover should happen without backup, import counts, ownership checks, digest checks, API smoke tests, and a rollback path to the prior runtime.

## Shared Contracts

`packages/contracts` contains provider-neutral JSON Schemas for:

- Project, Scene, and Shot;
- Asset;
- PromptRevision;
- GenerationJob and JobEvent;
- LineageEdge;
- ProviderConnection.

These schemas define portable wire shapes. Lifecycle ordering, user authorization, referential integrity, secret custody, and storage transactions remain service responsibilities.

## Compatibility Policy

Legacy `image-sub2api-studio`, `SUB2API_*`, old VPS paths, route names, and browser storage keys may remain where they protect upgrades and existing data. They are compatibility contracts, not naming guidance for new features.

New product copy, packages, logs, and deployment defaults use `Image Agent Studio` / `image-agent-studio`. See [`NAMING-LINES.md`](./NAMING-LINES.md).

## Related Documents

- [`GO-SERVER-CORE.md`](./GO-SERVER-CORE.md): Go runbook and migration checkpoints.
- [`migration-v1.md`](./migration-v1.md): phased cutover and rollback plan.
- [`PROVIDERS.md`](./PROVIDERS.md): provider route and adapter behavior.
- [`MULTI-CLIENT-ARCHITECTURE.md`](./MULTI-CLIENT-ARCHITECTURE.md): client boundaries and explicit mobile limits.
- [`packages/contracts/README.md`](../packages/contracts/README.md): schema set and validation.
