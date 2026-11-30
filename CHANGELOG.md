# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.34] - 2026-11-30

### Added
- **Bilingual Canvas Showcase, Runtime Mode Matrix & Developer Guides**: Added real infinite-canvas multi-node branching screenshots (`canvas-workflow-en.png` / `canvas-workflow-zh.png`), runtime mode comparison (`local` / `gateway` / `standalone`), a 3-line standalone quickstart, prebuilt GHCR multi-arch container instructions, `docs/CSS-ARCHITECTURE.md`, and the 3-step provider adapter guide in `docs/adapters/README.md`.
- **Modular Root Shell, Canvas & Go Stores**: Extracted `useStudioAuthAndProviders.js`, `useStudioLibraryAndHistory.js`, `useCreationDeskState.js` (**421 lines**), `useDeskViewModels.js` (**586 lines**, delegating pure panel assembly to `useDeskPanelProps.js` **348 lines**), `deskGenerationRunners.js`, `useDeskTemplateAndCaseSync.js`, `useDeskSnapshotHelpers.js`, `CanvasComposerSection.jsx`, `DeskCanvasPanels.jsx`, `useDeskGenerationEngine.js` (**478 lines**), `useDeskQueueController.js` (**481 lines**), `useRemoteGenerationSync.js` (**224 lines**), and `useCanvasNodeActions.js` (with full domain-grouped panel props across `SingleGenerationWorkspace`, `CanvasComposerSection`, `DeskParameterDrawer`, `RightContextPanel`, `CanvasPlane`, `SettingsPanel`, `LeftRail`, `CanvasNodeCard`, `StudioDeskOverlays`, and `StudioAppModals`), plus three-layer `StudioErrorBoundary` isolation (`src/studio/util/errorSanitize.js`), while modularizing Go `internal/sqliteauth` (**7** implementation files with WAL `readDB` `query_only(1)` read-only connection pool + `RLock()` hot paths on `VerifySession`, `GetCreditSummary`, `ListCreditTransactions`) and `internal/httpapi` (**6** implementation files alongside explicit `v1.x` legacy isolation).
- **Operations Env Helper, Packaging & Hardening Tests**: Added `scripts/ops-env.mjs` (`quickstartOnly`, `parseOpsCliArgs`, and `buildQuickstartSubprocessArgs` isolation) and `--quickstart` parity across `scripts/ops-upgrade.mjs`, `ops-self-check.mjs`, `ops-backup.mjs`, and `ops-restore.mjs`, `npm test` / `npm run check:fast` / `npm run help` / `npm run package:lite` / `scripts/README.md`, **49** unit tests (including real-path double-drive-case `react-dom/server` JSX render verification across `StudioErrorBoundary`, `CanvasPlane`, `SingleGenerationWorkspace`, `LeftRail`, and `CanvasNodeCard`, `useDeskQueueController.test.mjs`, and `scripts/ops-env.test.mjs`), `TestStoreWALReadPoolAndConcurrentReads`, `TestRecoverInterruptedJobsReconcilesPendingRefundOnCanceledJob`, `TestVerifySessionAndCreditReadsStayReadOnlyConcurrent`, `TestPersistMediaRejectsSpoofedHTTPAndDataURLAndRedirects`, `TestDetectSupportedVideoMIMETLVAndMP4BrandGuards` (strict EBML VINT TLV + MP4 still-image brand rejection), `TestStoreSharedResultURLBlocksPrivateSSRFTargets`, `TestLocalLoopbackModeBindsSingleCanonicalWorkspaceDir`, `cmd/studio-server` & `internal/config` unit suites, desktop `ValidateRemoteURL`, `WebViewUserDataDirFor` isolation & `cmd/studio-desktop` tests, `desktop-go/internal/webui` dual-state embed test, and 24-goroutine `TestConcurrentCreditReservationAndIdempotentRefund`.

### Changed
- **Deep Frontend Decoupling, CSS `@layer` & Entry Asset Slimming**: Modularized root `src/studio.jsx` (**403 lines**), `useDeskViewModels.js` (**586 lines**), and `CreationDesk.jsx` (**476 lines**); upgraded `check:symbols` with two-pass AST component props validation (**154** `src/**/*.{js,jsx}` files, **55** component prop contracts, conditional/loop hook guard, `0 issues`) and `check:boundaries` AST DFS cycle detection (`0 circular dependencies`); expanded `check:i18n` auto-discovered bare-Chinese guards across **116** files (`1,314` `t()` calls); eliminated all `@import` directives (`0 @import` across `src/**/*.css`) and retired `studio.canvas-composer-mobile.css` into **19** consolidated physical entry stylesheets, populated all four `@layer tokens, base, components, utilities;` layers in `src/studio.css`, and pruned shadowed CSS declarations + Golden-verified redundant `!important` overrides down to **1,261** (**7,797 -> 1,261**, an **83.8%** reduction) alongside PostCSS + LightningCSS AST dedupe, bringing production entry CSS down to **695.0 KB** (`740 KB` gate) and entry JS at **304.0 KB** (`380 KB` gate).
- **Multi-Arch Docker, GHCR Publishing & Dynamic 3-Mode Switching**: Added `$BUILDPLATFORM` + `linux/amd64,linux/arm64` cross-compilation in `Dockerfile` (with `STUDIO_BASE_PATH` / `VITE_BASE_PATH` build args forwarded cleanly from `deploy/quickstart/docker-compose.go.yml`), dynamic `<meta name="studio-auth-mode">` injection, Go caching + restart session/token verification + multi-arch buildx validation in `ci.yml`, unified `resolve-ref` + exact `commit_sha` OCI revision label + pre-release `:latest` guard on `publish-ghcr` and deterministic `checkout_ref` handoff to `publish-lite.yml` in `release-go.yml`, SHA-pinned GitHub Actions, and `stop_grace_period: 20s` across Compose services.
### Fixed
- **Windows Desktop Single-Instance Precision & Lifecycle (`apps/desktop-go`)**: Added `.desktop-instance.pid` (`0600`) with `EnumWindows` PID + `"image agent studio"` window-title verification (`DataDir`-scoped Win32 Mutex `Local\ImageAgentStudio_<hash16>`), atomic `config.Save()`, clean `os.Exit(run())` shutdown, explicit Win32 confirmation before remote-to-local fallback, and actionable WebView2 vs `DataDir`-lock guidance.
- **Workstation UI, Canvas & Onboarding Polish**: Compressed empty composer dead-space, aligned `.sideBrand strong` line-height so descenders like `g` never clip, unified topbar segmented controls and hid unhovered `.sideProjectDelete` noise, adjusted composer right padding and dark-mode hairline card borders, added `34px` vertical collapsed reference pill on desktop, preserved mobile empty-folded action button visibility, balanced the 7 onboarding presets into a `4+3` flex grid with readable skip contrast, and unified canvas connector breathing room.

### Security
- **Server-Go, SQLite & Frontend Boundary Hardening**: Added file-backed SQLite WAL `readDB` `query_only(1)` pool for concurrent non-blocking reads while keeping writes serialized (`SetMaxOpenConns(1)` + `Ping(ctx)`), added `refundPending` reconciliation inside `RecoverInterruptedJobs()` for failed close/cancel refunds, enforced pre-decode size bounds + PNG/JPEG/WebP magic-header & strict declared-vs-detected MIME equality, added MP4 (`ftyp`) + WebM `webm` DocType header verification (`detectSupportedVideoMIME`), upgraded `atomicWriteFile` to `0o600` + `f.Sync()`, wrapped SQLite mutations in transactions, rewrote `ListUsersWithBilling` to a single `LEFT JOIN` query + `rows.Err()` checks, capped SSE writes (`10s`), enforced SSRF `netguard` + `TrustedProxies` `O(1)` rate limiting, and achieved 100% frontend/backend secret redaction parity (`errorSanitize.js` / `redactSecret`).

### Upgrade, Migration & Rollback Notes
- **Before Upgrading**: Always back up your SQLite database, config, and generated assets with `npm run ops:backup` (or archive `STUDIO_DATA_DIR`). Never run `docker compose down -v` when upgrading Docker volumes.
- **Docker / VPS Upgrade**: Pull `v1.0.34`, review `.env.example` (set `STUDIO_ALLOWED_ORIGINS` for browser origin; non-loopback `local` deployments auto-generate `STUDIO_LOCAL_WORKSPACE_TOKEN`), and run `docker compose up --build -d` or `npm run ops:upgrade`.
- **Windows Desktop Upgrade**: Extract the new zip and keep your existing `data/` folder next to `Image-Agent-Studio-Desktop.exe` (or in `%APPDATA%`); existing sessions, history, and SQLite WAL data remain intact.
- **Rollback to `v1.0.33`**: Stop the running service, restore your pre-upgrade `ops:backup` snapshot if needed, check out `v1.0.33` (or re-run the `v1.0.33` binary/container image), and verify with `npm run ops:self-check`.

## [1.0.33] - 2026-11-29

- Refactored the Studio workstation UI hierarchy: unified the 52px single-row topbar across desktop and 390px mobile, redesigned the single-flow prompt-first sticky-footer composer, improved dark-theme contrast (`generationTimingPanel` semantic tokens, unified single-row rail controls), prevented canvas/storyboard control collisions, improved Gallery/History card alignment, and delivered a crisp `login.html` sign-in card.
- Upgraded the zero-config onboarding experience (`FirstRunGuide`): expanded to 7 one-click presets (including OpenRouter & Sub2API), added smart URL normalization (`urlNormalize.js`), API key visibility toggle, live connection latency/model-count test with categorized error hints, skip option, full `zh-CN`/`en` i18n coverage, and auto-trigger for clean `local` Go containers and Desktop launches.
- Implemented & hardened the pure-Go production server (`apps/server-go/internal/production`, `netguard`, and `sqliteauth` with `modernc.org/sqlite` WAL): unified SSRF/DNS-pinning outbound protection across all routes, `umask(0077)` + `0600` atomic storage, `TrustedProxies`-gated XFF IP resolution, recursive secret stripping across sessions/records/backups, SVG CSP sandbox headers, `STUDIO_BASE_PATH` support, and graceful SSE/worker shutdown.
- Hardened the pure-Go Windows desktop client (`apps/desktop-go`, `CGO_ENABLED=0` Edge WebView2): removed private defaults, added portable mode (`data/` or `portable.flag`), preferred loopback port persistence (`18787..18799`), persisted workspace token, native startup error dialogs, and origin-checked pure-DOM `Ctrl+Shift+D` switcher.
- Added `npm run dev:local`, upgraded Docker images (`golang:1.26-alpine`, `nginxinc/nginx-unprivileged:1.27-alpine`, `no-new-privileges:true`, `cap_drop: [ALL]`), fixed quickstart `env_file` precedence, added CI checks for `desktop-go` and `studio-go-allinone`, and added `release-go.yml` automation.

## [1.0.32] - 2026-11-28

- Unified the workstation visual language under the Atelier Slate tokens across composer, canvas, gallery, modals, login, and left-rail controls, while trimming redundant entry CSS and adding a PWA web manifest (`manifest.webmanifest`).
- Added a lazy-loaded `Ctrl/Cmd+K` Command Palette, workspace switching hotkeys (`Ctrl/Cmd+Shift+L`, `Alt+1/2`), and an interactive A/B `CompareOverlay` (split slider, side-by-side, and original toggle).
- Embedded and extracted `ImageAgentStudio` PNG `tEXt` metadata on image downloads and reference uploads, plus pure client-side Store-mode ZIP batch export and keyword/type filters in the History gallery.
- Added single-run session confirmation skip control, dynamic queue concurrency selection (`1/2/3/5`), completed queue cleanup, result-to-canvas continuation, storyboard consistency anchors, and live gateway connection latency testing.
- Added server-side generation job SSE streaming (`/studio-api/generation-jobs/stream` without holding user data locks), multimodal image-to-prompt reverse inference (`/studio-api/prompt/reverse`), optional `/studio-api/library` filtering/pagination, and the read-only `/studio-api/agent/context` bridge (`docs/AGENT-BRIDGE.md`).

## [1.0.31] - 2026-10-16

- Split administration into seven pages with desktop navigation, a mobile drawer, and independently saved configuration drafts.
- Added encrypted platform suppliers, model synchronization, publication, per-operation credit pricing, and an explicit platform-model onboarding choice.
- Kept personal-key calls separate from platform billing; added server-side charging, duplicate protection, partial-output refunds, and recovery checks against original ledger and supplier identities.
- Preserved failed-task errors during polling and removed prompt text and raw gateway HTML from error dialogs while retaining error codes and request IDs.
- Included the administrator entry page and operations guide in release packages.

Platform suppliers require administrator configuration and publication. This release does not establish recovery of external Grok video providers returning HTTP 502.

## [1.0.30] - 2026-10-03

- Updated the production Undici runtime to 7.29.1 to address the published security advisories affecting provider requests.
- Hardened the systemd service with filesystem, device, capability, kernel, and privilege restrictions while preserving the configured data directory.
- Added HSTS to the standalone Nginx guidance and updated public route smoke examples to use placeholder production URLs.
- Removed legacy public origin references from deployment defaults.

## [1.0.29] - 2026-10-01

- Added protocol-aware Gemini image routing while preserving OpenAI-, NewAPI-, Sub2API-, and xAI-compatible provider paths.
- Persisted provider model capabilities during synchronization so generation uses the selected model's declared protocol.
- Added an image/video workflow board with prompt inheritance, thin branch links, per-node results, and session isolation.
- Added durable Go job lifecycle transitions and recovery coverage for workflow execution.
- Expanded provider, workflow, reference, and canvas regression checks.

## [1.0.28] - 2026-09-18

- Consolidated deployment presets, Nginx subpath routing under `/studio/`, and systemd hardening documentation for VPS installations.
- Refined history backup/restore validation and reference-image upload safeguards across desktop and server runtimes.

## [1.0.27] - 2026-09-10

- Improved multi-image reference selection, mask editor stability, and responsive prompt composer ergonomics across desktop and mobile viewports.
- Expanded automated UI regression coverage for gallery inspection, session switching, and provider error reporting.

## [1.0.26] - 2026-09-05

- Keep each history result tied to its own prompt, model, size, and download/share metadata.
- Use independent, keyboard-accessible dialogs for image/video previews, full prompts, sharing, and queue errors.
- Give prompt-only previews a full reading area and keep copy/use actions visible while scrolling.
- Align download, share, and close controls at the top right on desktop and mobile; remove the empty video side column.
- Preserve video type and generation settings when sharing to the inspiration library.
- Add browser coverage for nested dialogs, per-result metadata, mobile geometry, prompt use, and native video controls.

> Note: Internal pre-release iterations `1.0.15`–`1.0.25` were consolidated into `1.0.26`.

## [1.0.14] - 2026-08-16

- Made the assistant route visibly independent from individual provider editors;
  the library now chooses a saved provider first and then its assistant model.
- Added an administrator-triggered GitHub Release VPS updater with a protected
  update request, pre-upgrade data backup, tag/version checks, and rollback to
  the previous deployed commit. No timer or silent background upgrade is enabled.

## [1.0.13] - 2026-08-16

- Split the history service into a one-package runtime manifest so VPS, Docker,
  and service zip installs no longer include frontend or desktop build tools.
- Updated Vite, PostCSS, nanoid, Babel, and Undici within their compatible major
  versions; full, production-only, and service-runtime audits now report zero
  known vulnerabilities.
- Moved Vite and its React plugin to development dependencies and added deploy
  contracts that reject service dependency drift or mismatched release versions.
- Made cancellation smoke tests deterministic and aligned dispatched-job checks
  with the existing unknown-result and billing-reconciliation contract.
- Updated the Vite configuration to the ESM-native directory API and removed
  recovery-test requirements for route explanation text already covered by
  request-level route tests.

## [1.0.12] - 2026-08-16

- Moved prompt-assistant selection out of provider profiles and into one
  provider-library route that selects an assistant provider and model.
- Added a two-step first-run guide that saves a URL, session-only key, and image
  model before directly submitting the user's first image generation.
- Tightened provider, login, and single-generation copy while adding softer
  panel motion, rounded controls, and responsive first-run layouts.
- Fixed prompt optimization after a successful non-streaming response and kept
  queue fingerprint construction behind the generation boundary.
- Added browser regressions for assistant routing, first-run generation, secret
  storage, provider deletion fallback, and mobile overflow.

## [1.0.11] - 2026-08-16

- Removed the blank footer below the idle single-generation workspace by making
  both columns fill the available viewport height.
- Split provider settings into mutually exclusive library and editor views, with
  a dedicated back action for new and existing provider drafts.
- Made manual credentials and account binding mutually exclusive, and now render
  model fields and defaults from the selected provider type.
- Added desktop layout, provider workflow, and standalone authentication-mode
  browser regressions.

## [1.0.10] - 2026-08-16

- Compacted the single-generation control column so the form and status panels
  fill the available width without an unused vertical gutter.
- Aligned the provider and model fields, removed redundant helper text, and made
  status metrics expand to fill their final row.
- Added visual regression checks for panel alignment, batch-count persistence,
  and independent four-image generation jobs.

## [1.0.9] - 2026-08-16

- Added a redesigned standalone login and account-recovery flow with one-time
  admin reset codes and a shorter 8-character minimum password policy.
- Changed image batch generation to fan out into independent queue jobs so each
  image has its own status, billing, history record, and server-side dedupe key.
- Polished the single-flow control column and prompt scrollbar so the left rail
  no longer reserves a large visible track or native arrow controls.
- Added frontend and executor regression coverage for password recovery and
  independent batch requests.

## [1.0.8] - 2026-08-16

- Made the saved provider library list-first in the standalone settings panel.
- Added a server-side credit recharge foundation with configurable shop links,
  one-time CDK redemption, and auditable credit transactions.
- Added the first standalone admin controls for recharge policy and CDK inventory.
- Added server-side Sub2API/NewAPI account binding with encrypted provider keys and
  a saved connection selector for generation.
- Reduced the default standalone password minimum to 8 characters without
  changing PBKDF2 hashing or login rate limits.

## [1.0.7] - 2026-08-01

- Forwarded the original `X-Client-Request-ID` through xAI-compatible video creation, polling, and protected content download requests.
- Added an affinity-sensitive regression test that rejects polling or content requests when the client request ID changes or is missing.
- Extended the bounded transient video-poll window to 450 failures by default (about thirty minutes at the default interval), covering provider-pool long tails that return temporary `404` responses while a task is still being scheduled.

## [1.0.6] - 2026-08-01

- Added bounded retries for transient `404`, rate-limit, and upstream `5xx` responses while polling asynchronous xAI-compatible video tasks.
- Added a regression test covering an account-pool miss followed by temporary unavailability and successful completion.

## [1.0.5] - 2026-08-01

- Detected PNG, JPEG, and WebP from returned image bytes before persisting xAI-compatible base64 results.
- Added a standalone regression test for JPEG bytes returned while the requested output format is PNG.

## [1.0.4] - 2026-08-01

- Requested `b64_json` output for xAI-compatible image generation so standalone history can persist image bytes without fetching temporary provider CDN URLs.
- Added browser and service regression checks for the durable xAI image response path.

## [1.0.3] - 2026-08-01

- Added an `xai-compatible` provider adapter for Grok Imagine-style image and asynchronous video routes.
- Normalized `request_id`, `status: done`, nested `video.url`, protected video content downloads, and HTTP-relative media URLs.
- Kept xAI image request bodies minimal by omitting unsupported `size` and `quality` fields.
- Enabled standalone video jobs through the persistent service queue and added model selection from saved provider settings.
- Added Git-sync configuration for `STUDIO_PROVIDER_TYPE` and `STUDIO_PROVIDER_BASE_URL`, plus Go dispatch coverage and browser/service smoke tests.

## [1.0.2] - 2026-07-28

- Added standalone self-registration so users can create Image Agent Studio accounts without admin-created credentials.
- Added `STUDIO_AUTH_REGISTRATION_MODE=open|disabled`, defaulting to open for independent multi-user deployments.
- Updated the standalone login page with a compact login/register flow and clean UTF-8 Chinese copy.
- Added service and frontend smoke coverage for registration, duplicate-account rejection, disabled registration, and session creation after signup.
- Passed the registration mode through Docker Compose and environment/config contract checks.
- Added a VPS Git sync deployment path so production can pull the repository, build locally, update static/service files, and verify protected data instead of relying on manual zip uploads.
- Documented the production data split between repository-managed code and `/var/lib/image-sub2api-studio` persistent history/library assets.
- Simplified the creation composer into a Codex-like bottom conversation, moved image parameters below the input, moved reference images into a right-side panel, and made generation progress easier to scan.
- Refined the bottom composer into a lighter two-line parameter dock to prevent controls from overlapping on narrower desktop viewports.
- Moved the session/route badge into the composer header, restored the left-side Inspiration Library entry, exposed upstream model-sync status for custom gateways, centered canvas nodes when reopening sessions, and aligned History Gallery actions.
- Added an independent collapsed state for the bottom parameter dock so the canvas/composer can gain vertical space while keeping a one-line parameter summary visible.
- Polished the parameter dock interaction with clearer hover/focus states, touch-friendly horizontal scrolling, scroll cues, and stable control sizing to reduce overlap risk.

## [0.8.1] - 2026-06-01

- Expanded the English UI pass across the canvas node controls, reference panel, bottom creation conversation, and parameter rail.
- Fixed current-session recovery for old cached `blob:` URLs by falling back to the persisted `/studio-api/history/.../assets/...` URL before rendering.
- Added browser verification for language switching and persisted asset recovery.

## [0.8.0] - 2026-05-30

- Added `SECURITY.md` to clarify supported scope, out-of-scope responsibilities, key handling, stored data, production hardening, and known limits.
- Added `RELEASE_NOTES.md` with the 0.8 persistence upgrade, deployment impact, verification checklist, and license/security notes.
- Clarified README review boundaries: the open-source package excludes real keys, the private production gallery, the production home page, and Sub2API backend implementation.
- Tightened license wording so the MIT license applies to project code, while community prompt templates and third-party content keep their own attribution and licensing requirements.
- Added Chinese/English UI switching in the lower-left account area and refreshed README screenshots.
- Redesigned the studio around an infinite canvas plus a bottom creation conversation.
- Added visible canvas lineage for #1 -> #2 / #3 continuation flows.
- Grouped the left project list and history gallery by creation session instead of splitting every generated image into a separate project.
- Improved the prompt assistant so the latest user direction wins, especially for derive, local edit, rewrite, remove, and replace instructions.
- Added pending-review states for timeout, manual stop, and interrupted generation, with clearer quota warnings when the upstream request may still be processing.
- Preserved streamed preview images on the canvas before final completion, reducing image loss after refresh or frontend interruption.
- Refined the bottom conversation UI, compact assistant action, parameter rail behavior, and project cards.
- Updated README screenshots, release story, deployment notes, and VPS update wording for the 0.8 release.

## [0.6.0] - 2026-05-28

- Added `/studio-api/session` for authenticated current-session persistence.
- The active canvas, selected node, prompt context, generation status, parameters, and recent result URLs can restore after refresh.
- Session image data URLs are converted into private user-scoped service assets instead of staying only in browser storage.
- The frontend fetches the remote session after login and debounces server-side session snapshots while editing or generating.

## [0.5.0] - 2026-05-28

- Stabilized image generation around direct image-model endpoints; current releases use `/v1/images/generations` for text-to-image, while `/v1/responses` is kept only for explicit compatibility testing.
- Routed reference-image editing and Mask redraw through `/v1/images/edits`.
- Added an infinite-canvas creation area where results remain in the current session and previous images can be selected for continuation.
- Masked user keys in the UI.
- Added the local development proxy `VITE_DEV_SUB2API_PROXY_TARGET` for real upstream testing.
- Reworked image/video workspaces, template library, inspiration plaza, history records, deployment docs, acknowledgements, and asset-library protection notes.

[Unreleased]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.34...HEAD
[1.0.34]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.33...v1.0.34
[1.0.33]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.32...v1.0.33
[1.0.32]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.31...v1.0.32
[1.0.31]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.30...v1.0.31
[1.0.30]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.29...v1.0.30
[1.0.29]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.28...v1.0.29
[1.0.28]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.27...v1.0.28
[1.0.27]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.26...v1.0.27
[1.0.26]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.14...v1.0.26
[1.0.14]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.13...v1.0.14
[1.0.13]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.12...v1.0.13
[1.0.12]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.11...v1.0.12
[1.0.11]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.10...v1.0.11
[1.0.10]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.9...v1.0.10
[1.0.9]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.8...v1.0.9
[1.0.8]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/margetrp-hub/image-agent-studio/compare/v0.8.1...v1.0.2
[0.8.1]: https://github.com/margetrp-hub/image-agent-studio/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/margetrp-hub/image-agent-studio/compare/v0.6.0...v0.8.0
[0.6.0]: https://github.com/margetrp-hub/image-agent-studio/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/margetrp-hub/image-agent-studio/releases/tag/v0.5.0
