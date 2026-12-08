# Release Notes

## 1.0.53

### Highlights

- **100% Solid Appearance Popover & Zero-Overlap 390px Workflow Topbar**: Eliminates all background bleed-through behind `.ui-ap-panel` in both light and dark modes, and eliminates the 2px overlap between the Canvas view switch and top-right Appearance button on `390×844` mobile viewports while preserving `>= 36×36px` touch targets.

## 1.0.52

### Highlights

- **Compact Sun/Moon Mode Switch & Opaque Theme Popover**: Replaces the two tall Light/Dark preview cards in the Appearance popover with a compact single-row Sun/Moon icon toggle and opaque panel surface to prevent background bleed-through.
- **Live-Audit Craft Fixes Across Gallery, Mobile Settings & Rail**: Fixes Back-to-Create button text contrast and secondary styling, keeps the History count badge visible in all states, fixes symmetric single-line View Prompt / Use buttons on video cards, prevents tab clipping in mobile Settings, aligns the desktop rail Login button horizontally, ensures `>=38px` touch widths on mobile workflow switches, and auto-recovers on transient dynamic CSS preload errors in `StudioErrorBoundary`.

## 1.0.51

### Highlights

- **Single-Generation Status Panel & Fixed Action Bar Polish**: Places `.singleStatusPanel` as a direct child of `.singleGenerationControlColumn` beneath `.singleGenerationFormPanel` while keeping `.singleFormScrollBody` independently scrollable above the fixed opaque `.singleActionBar`, ensuring all CI layout & route smoke tests pass with zero overlap.
- Includes all `1.0.50` site-wide UI hierarchy upgrades (two-column Settings Center, dedicated `HistoryWorkspacePanel`, Quick Generate right-hand Ready-to-Create showcase, video filter pills, workflow topbar/context-drawer zero-occlusion fixes, `.slidingPillThumb` fix, opaque auth dialog, and unified `WandSparkles` brand identity across login/admin).

## 1.0.50

### Highlights

- **Site-Wide UI Hierarchy, Split Workspaces & Craft Polish**: Upgrades Settings into a clean two-column center (`Models & Providers` / `Appearance & Language` / `Account & Guide`), splits History into a dedicated `HistoryWorkspacePanel` with an informative empty stage, and turns Quick Generate's right-hand empty pane into an active-parameter showcase with one-click image/video starter cards.
- **Zero-Occlusion Layouts Across Desktop & Mobile**: Separates Quick Generate's scrolling form body from an opaque fixed bottom action bar; docks the workflow right context panel at `top: 52px` below the topbar so top-right utility buttons stay clickable; collapses the context drawer by default on narrow viewports (`<=900px`); fixes `.slidingPillThumb` drift under `Material`/`Geist` design languages.
- **Settings, Gallery, Auth & Admin Details**: Fixes multi-line pill radii clipping text, hides empty Platform Provider cards, stacks the AI Optimizer & Critique route bar cleanly without dropdown truncation, adds video category filter pills, eliminates auth dialog translucency bleed-through, unifies the `WandSparkles` brand mark and placeholders across `login.html` and `admin.html`, and adds a direct BYOK studio link on the login page.

## 1.0.49

### Highlights

- **Template Variable Editor Flex Layout & Zero-Overlap Fix**: Converts `.lightboxPromptPanel` from a 3-row CSS grid to a vertical flex column so `.lightboxTemplateArgs` always preserves its intrinsic height (`>=120px`) while `.promptSectionList` scrolls cleanly below on both desktop and mobile viewports.
- **Parameter Input Accessibility & Regression Guard**: Adds `aria-label` to template argument inputs, ensures editing any field re-enables live parameter substitution, and adds an end-to-end Playwright non-overlap & replacement test in `smoke-studio-modal-flows.mjs`.

## 1.0.48

### Highlights

- **Interactive Template Variables & Clean Card Summaries**: Detects `{argument ...}` placeholders (including JSON-escaped tokens) in `Lightbox` for live value editing before copying or applying to the desk, and turns raw JSON or prefix-tagged card excerpts into concise human-readable summaries.
- **Continuous Gallery Lightbox, Quick Categories & Visual Token Cleanup**: Adds Previous/Next browsing (`←`/`→` and buttons), inline favorite toggling, real template titles with category/source chips inside `Lightbox`, quick horizontal category filter pills, quick action controls on video cards, Back-to-Top navigation, and unified tokenized styling in `studio.gallery-workspace-base.css`.

## 1.0.47

### Highlights

- **Full Inspiration & Video Prompts Without 160-Char Truncation**: Resolves full library and video-inspiration prompts asynchronously when opening Lightbox previews or clicking Use/Copy (including anonymous guest mode), adds anonymous detail endpoints for `/studio-api/video-inspirations/:id` and `/studio-api/prompt-presets/:id`, and provides a `prompt` fallback for `promptPreview`.
- **Sequential Section Numbering & Whole-Block JSON Prompt Display**: Fixes `PromptSectionList` numbering gaps (`1 -> 3` becomes `1 -> 2 -> 3`) and keeps structured JSON / template JSON prompts intact in a monospace block.

## 1.0.46

### Highlights

- **Independent AI Optimizer & Critique Model Controls**: Adds an inline `Optimizer / Critique` provider + model selector directly inside the AI Auto-Tune configuration panel (shared across Single-Generation and Canvas), a model-aware Refine button Tooltip, and clarified Settings copy.
- **Full Appearance Token Fidelity & Sliding-Pill Fix**: Wires font presets directly into `--studio-font-sans`/`--studio-font-display` with CJK fallbacks, connects all major workbench/gallery/modal typography to live `13px–18px` `--studio-font-scale` sizing, expands `compact` density spacing, fixes topbar `.slidingPillThumb` positioning under `Material` / `Geist` and collapsed rails, binds Auto-Tune radii to design tokens, and removes the unnecessary prompt textarea resize grip.

## 1.0.45

### Highlights

- **Unified Icon-Only Top-Right Utility Bar & Deduplicated Rail Actions**: Converts the Command Palette, Language, and Appearance triggers into crisp uniform icon buttons with Tooltip hints and a compact color-swatch corner dot across workbench and gallery headers, removes redundant desktop Login and Settings/Connection buttons from the top-right bar (preserving them in mobile headers and adding a Login trigger to the collapsed left rail).

## 1.0.44

### Highlights

- **Canvas Topbar En/Zh Zero-Overlap Fix (`<=1680px`)**: Expands Canvas-mode compact header breakpoints to `1680px` and isolates `.workbenchTopLeft` overflow so English (`1440px`) and Chinese (`1280px`) Canvas headers keep every switch clickable with zero overlap against `Ctrl K`.

## 1.0.43

### Highlights

- **1280px Canvas Guest Topbar Fix**: Ensures `.workflowViewSwitch` stays strictly single-line even before loading the storyboard chunk, protects `.commandKButton` (`Ctrl K` keycap) from shrinking or clipping when the guest `Login` button is present, and adds compact icon compaction below `1360px` in Canvas mode.
- **Gallery Cached Thumbnail Hydration**: Adds an eager `img.complete && naturalWidth > 0` state sync in `GalleryThumbnail` so cached inspiration thumbnails always transition out of `.isPending` cleanly.

## 1.0.42

### Highlights

- **Anti-Plastic Optical Neutral Chrome & Solid CTAs**: Replaces rainbow ambient gradients, oversaturated backdrop blurs, and glowing gradient buttons with a calibrated neutral gallery canvas (`#f3f5f8` light / `#0c0e12` dark, defaulting to light), crisp three-tier physical surfaces, and solid palette CTAs across all 8 palettes.
- **Consistent 4-Page Visual Identity & Balanced Typography**: Aligns `studio.html`, `index.html`, `login.html`, and `admin.html` under unified neutral theme tokens and dark/light sync, removes legacy grid/circle overlays from login and mismatched serif marks from admin, and normalizes bloated `800–950` weights to a restrained `400–700` hierarchy with `text-wrap: balance`.
- **Compact 1280px Desktop Topbar & Modal Token Parity**: Eliminates Canvas-mode topbar button wrapping and `Ctrl K` keycap clipping on `1280px` laptop viewports, binds dialog and composer radii cleanly to design-language tokens, and shrinks Entry CSS to `718.88 kB`.

## 1.0.41

### Highlights

- **Glisse Liquid Glass Theme System & Centralized Tokens**: Introduces the new Glisse (iOS 27) liquid glass visual language alongside 5 design languages, 8 accent palettes, light/dark modes, and a lazy-loaded `AppearancePickerPanel` driven by unified `:root` design tokens.
- **Unified Shared UI Primitives & Top-Right Workbench Utilities**: Adds shared `Select`, `SearchField`, `Segmented`, and Portal `Tooltip` components across the studio, consolidates Quick Guide, Language, Light/Dark, and Appearance actions into the top-right utility bar (`TopUtilityActions`), removes duplicate bottom-left rail controls, and adds collapsed rail tooltips.
- **Desktop Bottom-Anchored Form Layout & Visual Bug Fixes**: Refines desktop Single-Generation spacing so controls anchor cleanly to the bottom edge, restores clean Canvas mode pills, fixes Geist square-radius consistency, removes gallery header ghost borders and empty-project text truncation, and keeps Entry CSS under budget (`<= 710 KiB`).

## 1.0.40

### Highlights

- **Guest-First Entry & On-Demand In-Workbench Auth Modal**: Standalone visitors now land directly in the creation workbench instead of being blocked on `login.html`. A lazy-loaded `StudioAuthDialog` opens only when signing in or triggering account-bound actions (platform credits, community publishing/reactions), preserving active prompt drafts cleanly and keeping first-screen entry CSS unchanged at `726.69 kB`.
- **Use Your Own API Key Without Registering (Go & Node Parity)**: Added a strict per-session `X-Studio-Guest-Id` BYOK proxy channel across the Go server and Node compat service so guests using `apiKeySource: "manual"` (own Base URL + API key) can sync models, optimize/critique prompts, and generate images or videos without an account, backed by isolated `guest-sessions/` storage with 24h cleanup, rate limiting, and `guest_byok_test.go` regression tests.
- **Workbench BYOK Ergonomics & UI Polish**: Added top-right/left-rail sign-in affordances, an in-settings guest BYOK banner, automatic assistant provider linkage for newly added BYOK providers, an inline Single-Generation prompt optimization suggestion bar, opaque light/dark modal input surfaces, and single-line confirmation checkbox alignment.

## 1.0.39

### Highlights

- **Product-Grade Micro-Interactions & Global Feedback**: Added a lazy-loaded bottom-right stacked Toast notification system (native `popover="manual"` Top-Layer, hover expand/pause, swipe-to-dismiss, SVG checkmark draw, and `ariaNotify`/`aria-live` accessibility), a tactile 3D `⌘K / Ctrl+K` topbar button, a spring-highlighted Command Palette with `<mark>` match highlights and consolidated group headers, `ResizeObserver`-synced sliding pill segmented switches across workbench/auto-tune controls, and a morphing checkmark copy button.
- **Lazy First-Screen Splitting & Scroll/Focus Craft**: Extracted `AutoTuneCritiqueCard`, `AutoTuneConfigBody`, and `StudioLightbox` into lazy chunks (keeping entry CSS under the `710 KiB` gate while adding rich polish), added global `:focus-visible` rings, 90ms press feedback, scroll-driven edge fade hints, gallery hover elevation, and streamlined Add Provider presets.
- **Three-Round Browser-Verified Fixes**: Restored full mobile (`375px`) navigation drawer items, eliminated `.canvasAutoTuneDock` overlap with Canvas toolbar and Storyboard batch buttons, lifted Storyboard empty-state CTA above the floating composer, removed duplicate `<select>` arrows on Chromium, enforced WCAG AAA dark-mode `--studio-on-primary` button contrast, stabilized Auto-Tune switch width on expand, and eliminated React render-phase toast `setState` warnings.

## 1.0.38

### Highlights

- **Widescreen Quick Generate Fit**: Compacted the desktop single-generation control column (`AutoTuneControlBar` compact 3-segment bar, collapsed `.singleAdvancedParams` zero-gap fix, and `900px`-viewport spacing polish) so controls fit cleanly without an internal scrollbar across standard and widescreen viewports.

## 1.0.37

### Highlights

- **Continuous Work & AI Auto-Tune Critique Loop**: Added `POST /studio-api/prompt/critique` (with multimodal vision scoring, automatic text-only fallback on HTTP 400/415/422, and enhanced ratio/quality context in `/studio-api/prompt/optimize`), `useAutoTuneSession`, `AutoTunePanel`, multi-round lineage chaining on the canvas, and single-click critique across results, canvas cards, and storyboard shots.
- **Illustrated Open-Source Image, Community & Video Libraries**: Bundled 44 original AI-generated visuals (88 WebP main/thumbnail assets under `public/image-library/`) across 12 curated official templates, 18 community inspirations spanning all 9 categories, and 14 illustrated video inspirations synced across Go, Node, and static runtimes, replacing untranslated `"Community template"` footers with localized CC BY 4.0 attribution.
- **UI Motion, Render Isolation & Reliability Fixes**: Added `studio.motion-polish.css` inside `@layer workbench` (`0fr -> 1fr` collapse with `inert`, `@starting-style` modal/queue entry, reduced-motion support), stabilized `updateLayoutSections` and heavy-panel `React.memo` boundaries, fixed `.canvasQueueDock` `{ x: null, y: null }` reload jump to `(0, 0)`, decoupled assistant billing isolation (`promptAssistantSettings?.apiKeySource`), and fixed Go `gemini-compatible` header forwarding plus `STUDIO_PROVIDER_CHAT_MODEL` / `gpt-4o-mini` fallback.

## 1.0.36

### Highlights

- **Composer & Param Shelf Stability**: Eliminated the folded composer left-shift on hover, unified `canvasFlowMode` + `workflowBoardMode` expanded grid rows, and fixed `.isEmptyComposer` parameter shelf clipping so toggles, selects, and segment pills render cleanly without bottom overflow.
- **Storyboard & Prompt Cleanup**: Restored full-bleed storyboard preview thumbnails with corner-anchored batch check toggles, stripped single-line `Root prompt: ... 提示词:` wrappers cleanly, and compacted prompt-zone card footers into a balanced single line.
- **Queue Drag, Flush Rail & Stage Framing**: Restored persistent dragging on `.canvasQueueDock`, aligned the right Context/Reference rail header seamlessly with the `52px` top bar, and elevated featured image framing in Quick Generate mode.

## 1.0.35

### Highlights

- **Production CSS Cascade & Cache-Busting Fix**: Prepends `@layer mobile-canvas-composer,tokens,base,components,utilities,workbench;` to all `@layer`-scoped production CSS assets (`scripts/lib/cssShadowDedupe.mjs`), verifies every built stylesheet in `check:studio-base`, and re-hashes post-processed CSS assets in `vite.config.js` so CDN/browser caches update cleanly.
- **Canvas, Rail & Queue UI Hotfix**: Fixed desktop folded composer overlap (`42x42` action buttons inside a `92px` grid track), left-aligned `.sidePrimaryNav button` labels, and fixed `.canvasQueueClearDone` / `.canvasQueueConcurrencySelect` wrapping and `42px` height expansion (`26px` single-line `nowrap`).
- **Source Author Attribution**: Stamped `ohlao` in `package.json`, `LICENSE`, HTML `<meta name="author" content="ohlao" />`, and internal runtime source headers.

## 1.0.34

### Highlights

- **Pure-Go Server & Zero-Electron Windows Desktop**: Static `CGO_ENABLED=0` Go server (`apps/server-go`) with embedded SQLite WAL + Windows Edge WebView2 desktop client (`apps/desktop-go`, portable `data/` / `portable.flag`, `Ctrl + Shift + D` local/remote switching).
- **Instant Multi-Arch Containers & Onboarding**: Run prebuilt `ghcr.io/margetrp-hub/image-agent-studio:v1.0.34` (`linux/amd64` + `linux/arm64`) with hardened read-only rootfs defaults, Bash & PowerShell snippets, 2-question quickstart guidance, 7 provider presets, and clear `(Standalone / 仅独立服务)` status feedback.
- **Canvas Sync, Storyboard, Model Auto-Sync & 320px Mobile Polish**: Eliminated the 800ms canvas autosave echo flicker and stripped internal `Root prompt:` wrappers from cards/history/inputs (`formatUserPrompt`), fixed folded composer clipping & collapsed-history blank voids, polished storyboard spacing (`workflow.addNextShot` + translucent shot checks) & top-mounted deduplicated History detail summaries, added 15s-throttled focus/visibility model auto-sync with namespace-aware model deduplication (`black-forest-labs/flux.1-dev`, `openai/sora-2`, `gpt-4o-image`, `imagen`, etc.), keyboard Focus Trap across 5 core dialogs + `CommandPalette`, and overflow-free `320px` mobile topbars with `>= 36px` touch targets.

### Choose Your Release Package

| Target Scenario | Recommended Asset | Notes |
| :--- | :--- | :--- |
| **Windows Desktop (Zero Config)** | `image-agent-studio-desktop-go-v1.0.34-windows-amd64.zip` | Pure-Go Edge WebView2 executable + embedded SQLite WAL (`--headless-check` verified on Windows runners) |
| **Multi-Arch Docker Image (GHCR)** | `ghcr.io/margetrp-hub/image-agent-studio:v1.0.34` | Prebuilt `linux/amd64` + `linux/arm64` all-in-one Go container (`studio-go-allinone`, also tagged `:latest`) |
| **Linux Server (Pure-Go Binary)** | `image-agent-studio-server-go-v1.0.34-linux-amd64.tar.gz` / `linux-arm64.tar.gz` | Static `CGO_ENABLED=0` `studio-server` (`-version` & `-healthcheck` included) |
| **Gateway Deployment (No Admin UI)** | `image-agent-studio-lite-v1.0.34.tar.gz` | Stripped static build + Compose manifest for Sub2API / NewAPI relays |
| **Frontend Static Patch (VPS/Nginx)** | `image-agent-studio-core-update-*.zip` | Drop-in `/studio/` frontend assets (`dist/`) |
| **Node Compatibility Service Patch** | `image-agent-studio-service-update-*.zip` | Minimal service wrapper & systemd/Nginx templates for existing Node VPS installs |

<details>
<summary>Detailed Engineering, Security & Architecture Changes Since 1.0.33</summary>

- **Go Server, Node Compat, Container OOBE & WAL Concurrency**: Separated `closeMu`/`writeMu` over WAL `readDB`, added **Loopback Container Guard** + persistent `.local-workspace-token` (`0600`) + CIDR `TrustedProxies` + `Set-Cookie` attribute stripping across both Go & Node `local` services (plus `login.html` immediate hash scrub & auto-unlock), atomic `BootstrapAdmin` (`POST /studio-api/auth/bootstrap`, `STUDIO_BOOTSTRAP_TOKEN` gate & `studio-server -create-admin` CLI), `120 MiB` (`125829120`) body limit with `88 MiB` Base64-safe video share cap (`share.js` + `gallery.shareAssetTooLarge`), strict MP4 64-bit `largesize` & WebM TLV checks, symmetric `ReadJobs`/`WriteJobs` protection for `refundPending` and all active task states (`dispatching`/`image`/`video`), `netguard` URL checks + tested 60s `readJSONBody` deadlines, and full test coverage across all **18** `server-go` packages.
- **Windows Desktop Single-Instance & Bridge Hygiene (`apps/desktop-go`)**: Added `DataDir`-scoped single-instance Mutex (`Local\ImageAgentStudio_<hash16>`) + `.desktop-instance.pid` (`0600`) with `EnumWindows` PID verification, per-`DataDir` isolated `WebViewUserDataDirFor`, `checkRemoteOrigin` (with default `:80`/`:443` normalization) bridge handler + cached `_URL` initScript origin sync and `noopener noreferrer` external link enforcement, and actionable WebView2 vs `DataDir`-lock guidance.
- **Frontend Domain Props Contracts & Order-Safe 6-`@layer` CSS Governance**: Consolidated `CreationDesk` (5 orthogonal bundles) and `GalleryWorkspacePanel` (4 bundles + `t`) via `deskPropsContract.js`, aligned `CanvasPlane` 6-bundle schema with `buildDeskPanelProps` and eliminated cross-module spread collisions & non-static bypasses in `check-frontend-symbols.mjs` (tested with negative failure-path specs in `check-frontend-symbols.test.mjs`); registered `@layer mobile-canvas-composer, tokens, base, components, utilities, workbench;` in `src/studio.css` (**1,672 lines**), audited all **40** workstation stylesheets (banning anonymous `@layer {}` and guarding 4 standalone entrypoints in `check:css`), extracted `scripts/lib/cssShadowDedupe.mjs` for source-order-preserving `@media` pruning in `vite.config.js` (`build:studio` entry CSS **713.91 kB** / `713,914` bytes under `710 KiB` gate; entry JS **305.05 kB** / `305,045` bytes), fixed canvas autosave flicker & `Root prompt:` UI leaks, composer compact/folded states, storyboard layout, History card/detail layout, model auto-sync & dedupe, EN 390px topbar/button alignment, Focus Trap across dialogs (`CommandPalette`, `FirstRunGuide`, `SettingsPanel`, `CompareOverlay`, `GenerationConfirmDialog`, `RegenerateDialog`), and CC BY/History i18n.
- **CI, Containers & Operations Alignment**: Added `$BUILDPLATFORM` multi-arch builds, Alpine `apk upgrade --no-cache` (main & Lite Dockerfiles), `stop_grace_period: 20s`, env-isolated regex-validated `push`/`workflow_dispatch` release tags in `release-go.yml` & `publish-lite.yml` (plus extracted Linux `amd64` tarball `./studio-server -version` verification), PowerShell native `-create-admin` & UTF-8 no-BOM `.env.quickstart` examples, `CONTRIBUTING.zh-CN.md` & `PUBLIC-ROUTE-SMOKE.md`, automated link/anchor/HTML/code-fence verification across **55** Markdown docs (`check:docs`), `ops:backup:quickstart` / `ops:restore:quickstart` / `ops:self-check:quickstart` / `ops:upgrade:quickstart`, and root `/` `302 -> /studio/` check in `allinone-zero-ci`.

</details>

### Upgrade, Migration & Rollback Notes

- **Pre-Upgrade Backup**: Run `npm run ops:backup` (or archive `STUDIO_DATA_DIR`) before upgrading containers or binaries. Never run `docker compose down -v` during upgrades or persistent SQLite/asset volumes will be destroyed.
- **Env & Security Changes**: Copy/compare `.env.example`; non-loopback `local` deployments auto-enable `STUDIO_LOCAL_WORKSPACE_TOKEN`, and browser access requires a matching `STUDIO_ALLOWED_ORIGINS` entry.
- **Desktop In-Place Upgrade**: Replace the binary from the new zip while preserving your adjacent `data/` directory (or `%APPDATA%` store).
- **Rollback**: Stop the `v1.0.34` service/container, restore the pre-upgrade snapshot via `npm run ops:restore` if schema or config changed, revert to `v1.0.33`, and verify with `npm run ops:self-check`.

Verification covers full `go vet` and `go test -count=1 ./...` across all `server-go` (**18** tested packages, zero untested packages) and `desktop-go` (**5** tested packages), **72** unit tests across **26** suites (test-registry & declared-dependency parity guarded), **156**-file AST & **56** component prop contracts (`0` issues), **118**-file i18n (**1,356** `t()` calls), **40**-stylesheet `@layer` CSS gates, **55**-doc encoding/link/anchor/code-fence verification, Playwright performance/ZH+EN 390px+320px-mobile/English-UI/canvas-composer/storyboard/history/modal smoke suites, visual QA across updated dark/light desktop/gallery/mobile screenshots, and headless Windows desktop `--headless-check`. Real upstream image/video generation depends on user-provided API credentials.

## 1.0.33

This release completes the Studio workstation UI unification, introduces a full production-parity Go server runtime keeping WAL SQLite compatibility, and ships a native zero-Electron Go Windows desktop GUI.

- **Workstation UI unification & mobile polish**: Unified the 52px topbar across desktop and 390px mobile viewports, rebuilt the single-flow workspace around a prompt-first sticky footer, eliminated light-mode high-contrast black button/box-in-box visual clutter, separated collapsed reference triggers from canvas queue docks, refined Gallery/History actions, and shipped a compact `login.html` entry card.
- **Production-parity Go server (`apps/server-go`)**: Added `internal/production` and `internal/sqliteauth` backed by pure-Go `modernc.org/sqlite` (`CGO_ENABLED=0`) in WAL mode, maintaining byte-for-byte compatibility with existing Node-created PBKDF2-SHA256 users, AES-256-GCM provider credentials, 71+ per-user workspaces, billing/CDK ledgers, community prompts, and multi-protocol OpenAI/edits/Gemini/xAI/video generation workers with SSE streaming when `STUDIO_RUNTIME_MODE=production` or `STUDIO_AUTH_MODE` is configured.
- **Native Go Windows Desktop GUI (`apps/desktop-go`)**: Delivered a standalone `CGO_ENABLED=0` Edge WebView2 application embedding the Studio frontend (`//go:embed all:dist`) alongside the local Go engine, featuring `Ctrl+Shift+D` switching between local offline workspace and remote Studio deployments, `--headless-check` self-verification, and cross-platform Go binary packaging (`npm run package:desktop:go`).

Verification covers CSS cascade/build-budget gates, i18n/theme/UI/HTML/naming/doc/repo/Go contracts, Node-to-Go SQLite & AES-256-GCM interoperability tests, `desktop-go` engine/config lifecycle tests, Playwright UI/layout/mobile/workflow/lightbox smokes, and release artifact checksum verification.

## 1.0.32

This release refines the Studio workstation design into a unified Atelier Slate system, trims first-screen assets, and expands creative workflow productivity, live queue responsiveness, and read-only external agent integration.

- **Design convergence & PWA**: Aligned left rail, composer, canvas toolbar, modals, gallery cards, and login surfaces on shared Atelier Slate tokens (`packages/theme/tokens.json`), reduced entry CSS overhead to 916.5 KB while keeping lazy chunks separated, and added `manifest.webmanifest` with theme-color metadata.
- **High-frequency creation controls**: Added the lazy-loaded `Ctrl/Cmd+K` Command Palette, an interactive before/after `CompareOverlay` slider, optimistic generation placeholders, session-scoped single-run confirmation skip toggle, dynamic concurrency selection (`1/2/3/5`) with completed-item cleanup, and result-to-canvas extension.
- **Metadata portability & batch export**: PNG downloads embed sanitized prompt/model/parameter metadata inside `tEXt` chunks (`ImageAgentStudio`), reference uploads auto-detect and offer one-click metadata import, and History adds prompt/model/type filters alongside client-side ZIP archiving with a `manifest.json` index.
- **Multimodal reverse prompt & storyboard anchors**: Added `POST /studio-api/prompt/reverse` (plus client fallback) to infer editable prompts from reference images, live gateway connection latency/model diagnostics in Settings, and character/scene/style consistency anchors on the workflow storyboard.
- **SSE job stream & read-only Agent Bridge**: Added `/studio-api/generation-jobs/stream` (non-locking SSE snapshot and job transition updates with polling fallback), backward-compatible `/studio-api/library` query filtering/pagination, and the secret-free read-only `/studio-api/agent/context` endpoint documented in `docs/AGENT-BRIDGE.md`.

Verification includes PNG metadata & ZIP unit tests, all theme/UI/CSS/i18n/boundary/service/deploy/doc/repo/HTML checks, Vite production and studio-subpath asset checks, persistence/gateway/integrity backend smokes, Playwright modal/layout/confirm/workflow/autosave smokes, and an isolated end-to-end verification of the new backend endpoints and frontend flows. Real upstream image/video generation and external gateway connectivity remain dependent on user-configured provider credentials.

## 1.0.31

The administrator console now separates user management, suppliers, registration, credits, redemption codes, and runtime configuration. Administrators can publish platform models and prices so customers can generate without their own API key.

- Seven focused administration pages include desktop navigation, a mobile drawer, retained drafts, and per-page saves.
- Platform supplier credentials are encrypted. Model sync preserves prices, leaves new models unpublished, and removes unavailable models from the customer catalog.
- The server calculates platform charges and prevents duplicate deductions. Partial batches retain charges only for delivered outputs; confirmed failed outputs are refunded at the original price. Unknown outcomes remain available for reconciliation.
- Imported backups cannot authorize generation or refunds, and recovering a platform video task checks its original ledger and supplier connection.
- Personal-key calls do not consume platform credits. New users can explicitly select a published platform model without entering a personal key; selection alone does not submit a paid request.
- Failed-task polling retains the actual error. Error dialogs no longer show inherited prompts or raw gateway HTML, and preserve structured provider errors, status codes, and request IDs.
- Frontend packages now include `admin.html`; service packages include the platform supplier module and operations guide.

Verification includes focused billing/provider contracts, service and backup/recovery tests, administration and onboarding browser tests, six error-detail browser scenarios, production build and package checks. The deployed frontend was checked against the public build and authenticated administration pages.

Pricing uses integer credits per output image/edit or per video task. Configure and publish suppliers and model prices before enabling credits. Existing billing settings are preserved. Real paid upstream generation was not part of this verification; this release does not resolve an external supplier's HTTP 502 outage.

## 1.0.30

This security release updates the provider HTTP runtime and makes the VPS hardening applied in production reproducible.

- Undici is pinned to 7.29.1 in both the full workspace and minimal service runtime.
- The systemd service runs with no new privileges, private temporary and device namespaces, a read-only filesystem outside the Studio data directory, an empty capability set, and kernel/control-group protections.
- The standalone Nginx guidance includes HSTS.
- Production documentation and smoke-test defaults use configured public host examples; legacy origins are no longer allowed by default.

Verification covers the complete local check suite, production-only dependency audits, deployment contracts, and public Studio health. Real paid image and video generation remains dependent on user-provided provider credentials.

## 1.0.29

This release adds provider-aware Gemini routing and a persistent image/video workflow board.

- Provider profiles now keep explicit image and video protocol metadata, including Gemini-native generation routes alongside OpenAI-, NewAPI-, Sub2API-, and xAI-compatible adapters.
- Model synchronization preserves protocol capabilities so selecting a synced Gemini model dispatches through the matching request contract instead of the generic image endpoint.
- Infinite-canvas sessions can be organized as image or video workflow nodes, with prompt inheritance, branch links, per-node status, and saved result metadata.
- Workflow jobs now expose durable lifecycle transitions in the Go service, making pending, running, completed, failed, and cancelled states recoverable after refresh.
- Storyboard and workflow state stay scoped to the active session, preventing prompts and results from crossing between conversations.
- Provider and workflow contract checks cover routing, model sync, job persistence, prompt inheritance, reference handling, and canvas cleanup.

Verification includes the repository's complete local check suite, focused Go tests, production build,
provider protocol smoke tests, and workflow storyboard browser coverage. Real paid upstream image and
video generation remains dependent on each user's configured provider account and is not exercised by
the release test suite.

## 1.0.28

This release makes inspiration publishing explicit and strengthens data durability.

- Saves remain private by default. Confirmed public shares are visible across signed-in accounts, support per-user voting and author withdrawal, and never expose account identifiers.
- Public media owns an independent copy. New remote links are converted to uploads when readable, with replacement uploads for expired links. Deleting old history preserves media used by existing private shares.
- Main prompt fields preserve up to 100,000 JavaScript characters and reject larger inputs explicitly instead of truncating them at 12,000.
- Task deduplication includes reference content, masks, provider settings, and video parameters; the service computes its own SHA-256 fingerprint instead of trusting the browser.
- Backup restores use a staged journal and whole-operation rollback after failures or process interruption. Personal restores do not republish global shares.
- Requests check cancellation before dispatch, avoiding a pre-aborted multipart upload crash.
- Minimal development dependency updates address the reported xmldom and fast-uri audit findings.

Verification coverage includes cross-account publication/access/withdrawal, concurrent voting,
prompt boundaries, media lifetime, input-aware deduplication, mobile sharing controls, and
restore failure/process-exit injection at all 11 file-switch positions. The file backend
still requires a single writer. Restore is not an fsync/power-loss transaction; existing
private shares are not automatically published. Real paid generation and Go compilation
are outside this release's verification.

## 1.0.27

This release hardens persistence, shared media, backup validation, and preview dialogs.

- Per-user in-process locks prevent concurrent history, session, job, and community writes from overwriting acknowledged changes.
- Multiline prompts preserve their internal formatting, and saved/shared results retain image and video generation parameters, including zero reference counts.
- New shares own copies of local result media, so deleting the source history does not break those shares.
- Video sessions persist MP4/WebM assets correctly, with validated byte-range reads.
- Backup payloads and asset paths are validated before existing data changes; restores are blocked while generation jobs are active.
- Authenticated image/video sharing previews release temporary blob URLs on close, with consistent English and Chinese parameter labels.
- Prompt lightbox styles are simplified, and the local regression suite now includes data integrity, backup, and modal hardening checks.

Verification: the complete `check:local` suite passed before the release-only version bump,
including all 10 data-integrity tests and browser regressions with local/mock data.
The file backend still requires a single writer process; prompts remain limited to 12,000
characters. Existing shares are not migrated, and backup restoration is not a crash-atomic
transaction. Real paid upstream generation and Go compilation/tests were not run.

## 1.0.26

This release fixes preview readability and keeps shared creations tied to their original generation settings.

- History previews and shares now use the selected result's prompt and parameters.
- Full prompts and queue errors open in independent dialogs with internal scrolling and copy actions.
- Pure text previews no longer reserve space for a missing image.
- Image/video download, share, and close controls share a compact top-right toolbar.
- Nested dialogs handle Escape and keyboard focus without closing the underlying preview.
- Video sharing retains its media type, duration, and frame rate in the inspiration library.

Verification: production build, source/i18n/UI checks, Studio modal flows, history lightbox/session/windowing,
community prompt flow, inspiration prompt/reference flow, composer layout, and standalone service smoke checks.

## 1.0.14

This release makes assistant routing explicit in the provider library and adds
a manual GitHub Release upgrade action to the administrator console.

### What Changed

- The provider library displays an independent assistant configuration.
- The assistant provider is selected from saved providers, and its model comes
  from that provider's synced response models or manual model entry.
- Provider editors never persist assistant model fields.
- Administrators can click "检查并更新" in the backend. The authenticated
  service queues a fixed request, and a root-owned systemd path/service checks
  the latest stable GitHub Release only for that request.
- The updater backs up data, deploys the exact tag, runs the existing checks,
  and rolls back to the previous commit on failure. No timer or silent update
  is installed.

### Verification

- `npm run smoke:provider:security`
- `npm run check:i18n`
- `npm run check:source`
- `npm run check:studio-build`
- `npm run check:release`

## 1.0.13

This patch reduces the production service install to its actual runtime
dependency and clears the dependency audit findings reported during deployment.

### What Changed

- Git-sync, Docker history images, and service zip packages now install from a
  dedicated runtime manifest containing only Undici.
- Frontend build tools remain available for builds but no longer enter
  production-only installs.
- Compatible security updates cover Vite, PostCSS, nanoid, Babel, and Undici.
- Deployment contracts verify the runtime dependency allow-list and keep the
  service manifest version aligned with the application release.
- Cancellation regressions now distinguish queued refunds from dispatched jobs
  that require billing reconciliation.

### Verification

- `npm audit --registry=https://registry.npmjs.org`
- `npm audit --omit=dev --registry=https://registry.npmjs.org`
- `npm audit --omit=dev --prefix deploy/service-runtime --registry=https://registry.npmjs.org`
- `npm run check:local`
- `npm run package:release`

## 1.0.12

This patch separates prompt-assistant routing from generation providers and
adds a direct first-image onboarding flow.

### What Changed

- Provider profiles now store only their connection and generation models.
  The provider library owns one independent assistant provider/model route.
- Prompt optimization and assistant chat use that selected assistant route,
  even when image generation uses another provider.
- New users can enter a provider URL, session-only key, image model, and first
  prompt in a compact two-step guide that submits the first generation directly.
- Provider and login surfaces use less explanatory copy, smoother panel motion,
  and responsive rounded controls inspired by the DSH desktop treatment.
- Fixed the prompt optimizer's successful-response return path and reset the
  assistant model safely when its provider is deleted.

### Verification

- `npm run smoke:provider:security`
- `npm run smoke:standalone:frontend`
- `npm run check:boundaries`
- `npm run check:css`
- `npm run check:ui`
- `npm run check:standalone-auth`
- `npm run check:storage-security`
- `npm run build`

## 1.0.11

This patch removes the remaining idle workspace gap and turns provider setup into
a focused, type-aware flow.

### What Changed

- The result panel now reaches the bottom of the single-generation workspace,
  while the idle status panel remains content-sized.
- Opening a new or existing provider replaces the provider library instead of
  stacking an editor below it.
- Manual API credentials and Sub2API/NewAPI account binding are explicit,
  mutually exclusive choices.
- Provider model fields and defaults follow the selected provider type, so
  image-only providers do not show video settings.

### Verification

- `npm run smoke:image:route`
- `npm run smoke:provider:security`
- `npm run smoke:standalone:frontend`
- `npm run check:i18n`
- `npm run build`

## 1.0.10

This patch tightens the single-generation workspace and removes the empty areas
that made the control column look fragmented.

### What Changed

- The form and status panels now occupy the full control-column width with no
  unused gutter beside them.
- Provider and model controls share the same top alignment, while redundant
  explanatory copy has been removed.
- Timing metrics flex across the complete status row instead of leaving empty
  cells, and the batch selector remains at the requested count while jobs run
  independently.

### Verification

- `npm run smoke:image:route`
- `npm run check:generation-executor`
- `npm run check:ui`
- `npm run check:css`
- `npm run build`

## 1.0.9

This release completes the standalone account recovery surface and makes image
batch generation a set of independent queue jobs.

### What Changed

- Added a redesigned login page with login, registration, and password recovery
  modes. Admin-generated reset codes are single-use, expiring, hashed in the
  database, and revoke previous sessions after a successful reset.
- A batch of four images now creates four independent image tasks with their
  own queue state, server job, billing reservation, history record, and dedupe
  fingerprint. The result panel still aggregates the batch for review.
- Removed the persistent left-column scrollbar gutter and unified the outer
  control and prompt scrollbars into compact, arrow-free tracks.

### Verification

- `npm run check:generation-executor`
- `npm run check:standalone-auth`
- `npm run smoke:standalone:frontend`
- `STUDIO_JOB_CONCURRENCY=1 npm run smoke:standalone:service`
- `npm run build`

## 1.0.8

This release publishes the provider-library correction and starts the standalone
account operations layer.

### What Changed

- The standalone provider settings open on the saved provider library.
- Admins can configure credit charging, registration rewards, generation costs,
  the CDK shop URL, and one-time credit codes.
- Users can redeem a CDK from the signed-in workstation; redemptions are
  recorded in the server-side credit ledger and cannot be reused.
- Users can bind Sub2API or NewAPI accounts; the service resolves and encrypts
  the provider key, while generation only receives a saved connection ID.
- The default password minimum is 8 characters. PBKDF2-SHA256, session expiry,
  and login throttling remain unchanged.

### Verification

- `npm run check:standalone:billing`
- `npm run check:standalone:providers`
- `npm run check:standalone:auth`
- `npm run build`

## 1.0.7

This hotfix keeps asynchronous xAI/Grok video requests on the same upstream
worker from creation through persistence.

### What Changed

- Video creation, polling, and protected content downloads now carry the same
  `X-Client-Request-ID`.
- Provider pools that use this header for task affinity now receive consistent
  affinity metadata across the full asynchronous lifecycle.
- The transient poll budget is now configurable and defaults to 450 failures,
  approximately thirty minutes at the default interval, so delayed provider
  scheduling is not reported as an early failure.
- The standalone service smoke test rejects a changed or missing affinity ID
  and covers more than 150 temporary misses while retaining the
  `404 -> 503 -> done` retry sequence.

### Verification

- `npm run check:xai`
- `npm run smoke:standalone:service`
- `node --check scripts/image-agent-studio-history-service.mjs`
- `npm run build:studio`
- Real Studio video creation, polling, protected MP4 download, and persisted
  asset playback on the standalone VPS

## 1.0.6

This hotfix prevents transient provider-pool misses from failing asynchronous
video jobs immediately.

### What Changed

- Video polling retries bounded HTTP `404`, `429`, and temporary `5xx`
  responses before marking a job failed.
- Permanent authorization and request errors still fail immediately.
- The standalone service smoke test now covers `404 -> 503 -> done` polling.

### Verification

- Real video creation returned a `request_id`.
- Polling reached `status: done`.
- The protected content route returned HTTP `206`, `video/mp4`, and an MP4
  `ftyp` signature.
- `npm run smoke:standalone:service`

## 1.0.5

This hotfix preserves the real image format returned by xAI/Grok providers.

### What Changed

- The standalone service now detects PNG, JPEG, and WebP from image bytes
  before selecting the persisted file extension and response MIME type.
- A provider can return JPEG bytes even when the generic workstation setting
  says PNG without creating a mislabeled asset.
- The standalone service smoke test now covers this exact mismatch.

### Verification

- `npm run smoke:standalone:service`
- Real VPS job returning JPEG bytes through a base64 image response
- Persisted asset MIME and file signature comparison

## 1.0.4

This hotfix makes xAI/Grok image results durable on standalone servers.

### What Changed

- `xai-compatible` image requests now include
  `response_format: b64_json`.
- The standalone service persists returned image bytes directly instead of
  depending on a temporary `imgen.x.ai` URL.
- The generic OpenAI-compatible, NewAPI, and Sub2API request bodies are
  unchanged.
- Browser and service contract tests now require the durable base64 response
  path.

### Why

Real VPS verification showed that image generation completed successfully,
but the provider CDN rejected data-center downloads with HTTP 403. Requesting
base64 output removes that external download from the persistence path.

### Verification

- `npm run check:xai`
- `npm run smoke:xai:route`
- `npm run smoke:standalone:service`
- Real `grok-imagine-image` request returning base64 image bytes
- `npm run build:studio`

## 1.0.3

This release adds a provider-specific xAI/Grok compatibility path while keeping
the workstation core independent from any gateway brand. It covers both direct
image generation and asynchronous video jobs, including the response shapes
used by the tested Grok Imagine endpoint.

### What Changed

- Added the `xai-compatible` provider preset and model detection for
  `grok-imagine-image` and `grok-imagine-video-*`.
- Image requests use `POST /v1/images/generations` with only `model`, `prompt`,
  and `n`; unsupported generic `size` and `quality` fields are omitted.
- Video requests use `POST /v1/videos/generations`, poll
  `GET /v1/videos/{request_id}`, and download protected content from
  `GET /v1/videos/{request_id}/content`.
- Standalone deployments can persist and execute video jobs through the same
  service queue as image jobs.
- Git-sync and Docker contracts now expose `STUDIO_PROVIDER_TYPE` alongside
  `STUDIO_PROVIDER_BASE_URL`; provider secrets remain server-side.
- Added route, service, model-sync, and Go dispatch regression coverage.

### Verification

- `npm run check:xai`
- `npm run smoke:xai:route`
- `npm run smoke:standalone:service`
- `npm run check:env`
- `npm run check:service-config`
- `npm run build`
- `npm run build:studio`

### Deployment Note

The release does not contain a provider key. For a standalone server, set
`STUDIO_PROVIDER_TYPE=xai-compatible`, `STUDIO_PROVIDER_BASE_URL` to the
provider's `/v1` endpoint, and `STUDIO_PROVIDER_API_KEY` in a protected server
environment file before restarting the service.

## 1.0.2

This release turns standalone deployment into a real multi-user setup: users can create their own Image Agent Studio accounts, while the deployment owner keeps provider credentials on the server.

### What Changed

- Added public standalone registration through `POST /studio-api/auth/register`.
- Registration is open by default with `STUDIO_AUTH_REGISTRATION_MODE=open`.
- Deployments can set `STUDIO_AUTH_REGISTRATION_MODE=disabled` for invite-only or private operation.
- The standalone login page now supports both login and account creation.
- Successful registration immediately creates a session, so new users can enter the workstation without an admin-created account.
- Docker Compose and environment contracts now pass the registration mode into the history service.
- Standalone smoke tests now cover public registration, duplicate-user rejection, disabled registration, frontend registration, frontend login, and server-owned provider routing.

### Verification

- `npm run check:standalone-auth`
- `npm run smoke:standalone:service`
- `npm run smoke:standalone:frontend`
- `npm run check:service-config`
- `npm run check:env`
- `npm run check:deploy`
- `npm run check:docker`
- `npm run build:studio`

## 1.0.1

This release completes the public rename to **Image Agent Studio** and removes old release-package naming from the publishing flow.

### What Changed

- README and README.zh-CN now describe the project as a standalone image agent workstation, with provider-neutral wording for official OpenAI-style APIs, custom OpenAI-compatible gateways, Sub2API, NewAPI, and future adapters.
- The package name is now `image-agent-studio`.
- New standalone deployments now default to `/opt/image-agent-studio-repo`, `/var/www/image-agent-studio`, `/opt/image-agent-studio`, `/var/lib/image-agent-studio`, and `image-agent-studio-history`.
- Legacy VPS deployments can still pass explicit paths such as `/var/www/ohlaoo-studio`, `/opt/image-sub2api-studio`, `/var/lib/image-sub2api-studio`, and `image-sub2api-studio-history`.
- The service package now includes standard `image-agent-studio` systemd and Nginx files plus Git-sync install, upgrade, backup, restore, and self-check helpers.
- Docker images now use `image-agent-studio-web:local` and `image-agent-studio-history:local`.
- The health endpoint reports `service: "image-agent-studio-history"` while keeping a legacy service hint for older monitoring.
- Backup exports now use `image-agent-studio-backup-*.json`; restore still accepts older `ai-image-workbench.user-backup` files.
- Release packages now use only:
  - `image-agent-studio-core-update-*.zip`
  - `image-agent-studio-service-update-*.zip`
- The old package wrapper entry was removed.
- The release checker now fails if legacy `image-sub2api-studio-*` or `ai-image-workbench-*` update packages appear in `release/`.

### Verification

- `npm run check:deploy`
- `npm run check:release`
- `npm run check:html`
- `npm run check:docs`

## 1.0.0

This release marks Image Agent Studio as a standalone self-hosted image creation workstation, with Sub2API kept as one compatible gateway path rather than the project identity.

The 1.0.0 line focuses on a stable creation loop: prompt conversation, reference images, direct image-generation routes, recoverable generation jobs, persistent history, large-canvas performance, Docker/VPS deployment, and a clearer provider abstraction for official APIs, OpenAI-compatible gateways, NewAPI-style gateways, Sub2API, and future model/video adapters.

### What Changed

- Public package name changed to `image-agent-studio`.
- Front-end configuration now prefers generic gateway variables:
  - `VITE_AI_GATEWAY_BASE_URL`
  - `VITE_AI_GATEWAY_MODEL_BASE_URL`
  - `VITE_AI_IMAGE_ROUTE`
  - `VITE_AI_RESPONSES_MODEL`
  - `VITE_AI_GATEWAY_LOGIN_URL`
- Docker and Nginx proxy configuration now prefer `AI_GATEWAY_UPSTREAM`.
- The history/session service now prefers `AI_GATEWAY_BASE_URL`.
- Existing `VITE_SUB2API_*`, `SUB2API_UPSTREAM`, and `SUB2API_BASE_URL` variables remain as compatibility aliases.
- Docker Compose defaults to `STUDIO_AUTH_MODE=local`, so the workbench can persist sessions/history without depending on an upstream account system.
- Gateway-authenticated deployments can still use `STUDIO_AUTH_MODE=gateway`.
- Provider settings now separate credential source (`apiKeySource`) from provider family (`providerId`), so existing gateway accounts, manual OpenAI-compatible APIs, and future NewAPI-style adapters have a clearer path.
- `src/studio/providers/registry.js` now stores route, auth, capability, parameter, and default-model metadata for provider families.
- Server-side generation jobs now persist provider metadata and normalize orphaned active jobs to `unknown` after a service restart or lost runner, instead of leaving them looking actively queued forever.
- Browser-side history now uses IndexedDB as an expanded local cache with localStorage as a fallback, reducing the chance that larger local histories disappear or overload localStorage.
- The history gallery now renders local session cards in batches, reducing the initial DOM and image-node pressure when a user has many saved sessions.
- The video inspiration gallery now renders cards in batches as well, keeping larger idea libraries lighter in the browser.
- Image template category/search results now render cards in batches too, so large prompt libraries avoid mounting every card at once.
- JSON persistence reads now tolerate UTF-8 BOMs, which makes Windows-authored backups and manual VPS recovery files safer to load.
- Large-canvas performance mode virtualizes offscreen image/video nodes and reduces SVG line animation load.
- Manual provider API keys are session-only in the browser. Provider configuration can persist, but raw manually entered API keys are migrated out of `localStorage` and kept only in `sessionStorage` for the current browser session.
- The local release gate now includes documentation encoding checks, so broken README or docs mojibake is caught before publishing.
- The large legacy composer and polish styles were split into focused CSS modules, reducing the chance that future UI work changes unrelated panels by accident.

### Compatibility Notes

- Existing `image-sub2api-studio-*` package names, service paths, systemd service names, and data directories remain supported so old VPS installs can upgrade without losing history or protected library assets.
- New deployments should prefer the `image-agent-studio-*` package names and generic `AI_GATEWAY_*` / `VITE_AI_*` environment names.
- `/v1/responses` image generation is treated as an explicit compatibility path only. The default image path is `/v1/images/generations`, and reference or Mask edits use `/v1/images/edits`.

## 0.8.1

This is a small repair release after the first 0.8 deployment.

- The language switch now covers the visible canvas controls, reference panel, bottom creation conversation, and parameter rail instead of only the outer shell.
- Current-session recovery now handles old cached `blob:` image URLs by falling back to the persisted `/studio-api/history/.../assets/...` URL, then resolving it through the authenticated asset fetch path.
- The release was verified with a browser language-switch smoke test and a persisted-asset recovery test.

## 0.8.0

`0.8.0` turned the early single-page image tool into a more complete gateway-backed creation workstation.

The main change is architectural: authenticated image generation can now be submitted as a server-side job through `/studio-api/generation-jobs`. The browser no longer needs to keep the original generation request alive for the result to be recoverable.

## Highlights

- Text-to-image uses `/v1/images/generations` by default.
- Reference image and Mask flows use `/v1/images/edits`.
- Prompt optimization uses `/v1/chat/completions` and is separate from image generation.
- Generated images are persisted by the studio service and can be restored after refresh.
- The infinite canvas keeps visual lineage between generated images.
- History is grouped by creation session instead of splitting every image into a separate project.
- User API keys are masked in the UI.
- Chinese/English UI switching now lives in the lower-left account area next to the theme/account controls.
- Docker Compose deployment is included for a complete runnable shape.

## Persistence Upgrade

The optional Node service now owns more than history records:

- `/studio-api/session` saves the current canvas and active session state.
- `/studio-api/history` stores session history and generated result URLs.
- `/studio-api/generation-jobs` creates, polls, and cancels server-side generation jobs.
- Generated result images are saved under the authenticated user's private asset directory.

The service does not persist the runtime API key used for generation jobs.

## Upgrade Notes

Traditional VPS deployment should upload both packages:

- `image-agent-studio-core-update-*.zip` to the Nginx static root.
- `image-agent-studio-service-update-*.zip` to `/opt/image-sub2api-studio`.

After the service package is updated:

```bash
cd /opt/image-sub2api-studio
sudo npm ci --omit=dev
sudo cp deploy/image-sub2api-studio-history.service /etc/systemd/system/image-sub2api-studio-history.service
sudo systemctl daemon-reload
sudo systemctl restart image-sub2api-studio-history
curl http://127.0.0.1:8787/studio-api/health
```

For Docker deployment:

```bash
cp .env.example .env
docker compose up --build -d
```

Do not run `docker compose down -v` unless you intend to delete history, jobs, and generated assets.

## Verification Checklist

- Final readiness audit:
  - `npm run audit:readiness`
  - This reruns the local gate, rebuilds and checks the release package pair from the current worktree, and requires the Docker runtime smoke. If Docker is not running, readiness remains unproven.
- Local no-paid-generation gate:
  - `npm run check:local`
  - This covers build, provider route dispatch, deploy config, Docker Compose parsed config, docs encoding, service persistence/cancel/restart behavior, browser history-session recovery, IndexedDB-backed local history recovery, manual provider key storage safety, history-gallery batch rendering, video-inspiration batch rendering, and image-template batch rendering.
- Docker runtime smoke when Docker is available:
  - `npm run smoke:docker`
  - This builds and starts the Compose stack, checks `/studio/`, `/studio-api/health`, and JS/CSS content types, then removes the temporary test stack.
- `npm run build:studio` completes.
- `/studio/` returns the built `studio.html`.
- `/studio/studio-assets/*.js` returns `application/javascript`, not `text/html`.
- `/studio/studio-assets/*.css` returns `text/css`, not `text/html`.
- `/studio-api/health` returns `{"ok":true}`.
- A normal image request appears in gateway logs as `/v1/images/generations`.
- A reference image or Mask request appears as `/v1/images/edits`.
- A prompt assistant request appears as `/v1/chat/completions`.
- Refreshing during or after generation does not remove persisted results from the current canvas/history gallery.

## Security and License Notes

- Source code is MIT licensed.
- Community prompt template content follows `CC BY 4.0` where applicable.
- The open-source package does not include the production home page, real API keys, or the full private image library.
- See [SECURITY.md](SECURITY.md) for deployment and data-boundary notes.
- See [Acknowledgements and Reference Boundaries](docs/ACKNOWLEDGEMENTS.md) for prompt and asset-source boundaries.

## Known Limits

- Stopping the browser wait does not guarantee upstream cancellation once the upstream gateway has accepted the request.
- If the service restarts while a job is already in flight, the job can become `unknown`; check gateway logs and the history gallery before retrying.
- Any prompt or asset returned to a browser can be inspected by that user. Use authenticated library APIs for private materials.
