# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.53] - 2026-12-09

### Fixed
- **100% Solid Appearance Popover Surface**: Switched `.ui-ap-panel` in `src/ui/appearance-picker.css` to solid `var(--studio-surface-solid)` with `backdrop-filter: none; isolation: isolate;` so underlying canvas/stage text never bleeds through in light or dark themes.
- **Zero-Overlap 390px Mobile Workflow Topbar**: Changed `.workbenchTopLeft` to `flex: 1 1 0` with compact `6px` header horizontal padding and `36px` minimum switch button widths so Storyboard/Canvas buttons never touch the Appearance button on `390px` viewports while keeping every touch target `>= 36×36px`.

## [1.0.52] - 2026-12-09

### Changed
- **Compact Sun/Moon Mode Toggle in Appearance Panel**: Replaced the two large Light/Dark preview cards inside `AppearancePickerPanel` with a sleek single-row Sun/Moon icon segmented toggle (`.ui-ap-mode-bar`) and raised `.ui-ap-panel` surface opacity so underlying canvas text never bleeds through.

### Fixed
- **Gallery Back-to-Create Button, History Count Badge & Video Card Actions**: Exempted `.galleryBackToDeskBtn` from primary CTA overrides and inherited button text color so Back to Create renders cleanly as a secondary pill with visible icon + label; rendered the History count badge consistently across empty and populated states; sized `.secondaryMiniButton` inside `.caseTileActions` to `width: auto` so video cards show symmetric single-line View Prompt + Use actions without vertical text stacking.
- **Mobile Settings Tabs, Rail Login Alignment & Chunk Reload Recovery**: Converted mobile Settings navigation into a 3-column grid so all 3 tabs fit without clipping; aligned desktop rail Login icon and label horizontally; raised mobile workflow switch button min-width to `38px`; upgraded `StudioErrorBoundary` Retry to reload the page on transient CSS/chunk preload failures.

## [1.0.51] - 2026-12-09

### Fixed
- **Single-Generation Status Panel Direct-Child Contract**: Kept `.singleStatusPanel` as a direct child of `.singleGenerationControlColumn` directly below `.singleGenerationFormPanel` (with `.singleFormScrollBody` scrolling independently above the opaque fixed `.singleActionBar`), preserving zero-overlap action bar behavior while satisfying all `smoke:image:route` layout assertions.

## [1.0.50] - 2026-12-09

### Added
- **Two-Column Settings Center (`SettingsExtraSections.jsx`)**: Upgraded the non-editing Settings modal into a structured two-column workspace with `Models & Providers`, `Appearance & Language`, and `Account & Guide` tabs, consolidating theme/language/style/palette/typography/density controls and account/credits/BYOK privacy info.
- **Dedicated History Workspace (`HistoryWorkspacePanel.jsx`) & Ready-to-Create Stage Showcase**: Split History out of `galleryWorkspace.jsx` into an independent module with record-count badges, dual CTA empty state, and 3 feature tip cards; upgraded the Quick Generate right-hand empty stage (`resultDisplay.jsx`) into an active-parameter showcase with 3 one-click starter cards (image + video) and an Inspiration Plaza link.
- **Video Inspiration Quick Filters & Guest Login Escape Hatch**: Added dynamic `videoIntentGroups` filter pills and symmetric View Prompt / Use actions on `VideoInspirationCard`, plus a direct BYOK studio link on `login.html` and a two-action admin gate card (`Sign in` + `Back to Studio`) on `studioAdmin.jsx`.

### Fixed
- **Settings Surface Radii, Empty Platform Card & Overflow**: Replaced `999px` pill radii on multi-line banners and provider rows with field radii (`12px`), hid the empty `Platform Providers` white card when unconfigured, stacked `.providerAssistantRoute` into two clean rows to stop dropdown truncation and horizontal overflow, and removed duplicate Configure buttons in `AutoTuneConfigBody.jsx`.
- **Quick Generate Fixed Footer Bar & Video Model State**: Separated `.singleFormScrollBody` from a fixed opaque `.singleActionBar` so expanding More Options or Auto-Tune never overlaps action buttons; added concise inline hint when no video model is available; fixed `currentSessionProject` displaying image models in video sessions.
- **Workflow Layering, Mobile Context Drawer Occlusion & Sliding Pill Drift**: Anchored desktop `.referenceSidePanel.isOpen` at `top: 52px` (`height: calc(100dvh - 52px)`) below the `52px` topbar so top-right utility buttons are never occluded; defaulted narrow viewports (`<=900px`) to `references: false`; added `position: relative; isolation: isolate` and dual-frame `MutationObserver` re-measurement for `.slidingPillGroup` under `Material`/`Geist` styles; balanced storyboard empty-state centering with video-mode guidance.
- **Auth Dialog Opacity, Brand Unity & Rail Labels**: Made `.studioAuthDialog` opaque with a clean backdrop to eliminate underlying bleed-through, added placeholders across auth/login inputs, unified the `WandSparkles` brand mark across workbench/login/admin, unified the Inspiration Plaza label, and added text labels to desktop expanded rail login buttons.

## [1.0.49] - 2026-12-08

### Fixed
- **Lightbox Template Variable Editor Layout Collapse & Overlap**: Switched `.lightboxPanel .lightboxPromptPanel` in `src/styles/studio.prompt-lightbox.css` from a fixed 3-row grid (`auto auto minmax(0, 1fr)`) to a vertical flex column (`display: flex; flex-direction: column`) with `flex: 0 0 auto` on header/meta/template-arg blocks and `flex: 1 1 0` scrolling on `.promptSectionList`, plus `.lightboxMetaChips:empty { display: none; }` and responsive `.lightboxTemplateArgList` max-height (`148px` desktop / `112px` mobile), eliminating zero-height collapse and overlap over the JSON prompt block.
- **Template Argument Input Accessibility & Live Sync**: Added explicit `aria-label={arg.name}` on parameter `<input>` elements in `src/studio/components/StudioLightbox.jsx` and forced `setApplyArgs(true)` on input edits so typing after toggling raw template view immediately updates the preview; added non-overlap and live replacement regression assertions in `scripts/smoke-studio-modal-flows.mjs`.

## [1.0.48] - 2026-12-08

### Added
- **Interactive Template Variable Editor & Readable Summaries**: Added `src/studio/util/promptTemplate.js` (`extractPromptTemplateArgs`, `applyPromptTemplateArgs`, `readablePromptSummary`) and `promptTemplate.test.mjs`; rendered inline variable inputs inside `Lightbox` so templates with `{argument name="..." default="..."}` (including JSON-escaped tokens) update live and apply clean executable prompts on Use/Copy; cleaned gallery card excerpts to strip raw JSON punctuation and prefix noise.
- **Gallery Quick Category Pills, Video Actions & Back-to-Top**: Added horizontally scrollable top category filter pills (`.galleryQuickCategoryBar`), direct Use-style quick action buttons on `VideoInspirationCard`, and a floating Back-to-Top button (`.galleryBackToTop`) in `GalleryWorkspacePanel`.

### Changed
- **Continuous Lightbox Browsing, Rich Metadata & Tokenized Gallery Surfaces**: Wired `index`, `total`, `onPrevious`, `onNext`, `favorite`, and `onToggleFavorite` into `GalleryWorkspacePanel`'s `Lightbox` (displaying actual template titles, localized category labels, and source attributions instead of raw `library` badges); replaced legacy hardcoded `999px` radii, heavy drop shadows, and `950` weights in `studio.gallery-workspace-base.css` with unified theme tokens.

## [1.0.47] - 2026-12-08

### Fixed
- **Full Library Prompts in Lightbox Preview & Guest Mode**: Kept `/studio-api/library` summary items eligible for on-demand detail fetching instead of marking them `staticLibrary: true`, relaxed `resolveLibraryCase` so both guests and signed-in users fetch full prompts from `GET /studio-api/library/:id` and `GET /studio-api/video-inspirations/:id`, exposed anonymous read access on `GET /studio-api/video-inspirations/:id` and `GET /studio-api/prompt-presets/:id` in Go and Node servers, added a `prompt` fallback when building `promptPreview`, and wired asynchronous detail resolution into `GalleryWorkspacePanel`'s `Lightbox` preview with a loading status hint.
- **Sequential Prompt Section Numbering & Structured JSON Rendering**: Fixed `PromptSectionList` line/sentence numbering from skipping odd indices (`1 -> 3 -> 5`) to strict sequential numbering (`1 -> 2 -> 3`), and rendered JSON and JSON-placeholder prompt templates intact inside a formatted monospace code block instead of splitting or truncating them at 160 characters.

## [1.0.46] - 2026-12-08

### Added
- **Visible Independent AI Optimizer & Critique Model Controls**: Exposed `assistantRoute` (`providerProfileId`, synced `responses` models, and `configured` state) via `useStudioAuthAndProviders`, `deskPropsContract`, and `useDeskPanelProps` directly into `AutoTuneConfigBody` (both Single-Generation and Canvas Auto-Tune panels) with inline provider/model selection and a quick "Configure" jump, added a model-aware `Tooltip` on the Single-Generation Refine button, and clarified Settings labels (`AI Optimizer & Critique Model (Independent)`).

### Fixed
- **Font Family, Text Scaling, Density & Sliding-Pill Desync Across Themes**: Bound `:root[data-ui-font]` directly to `--studio-font-sans` and `--studio-font-display` with full CJK/Latin fallback stacks so font preset switching updates the entire workbench immediately; wired `--studio-fs-*` tokens scaled by `--studio-font-scale` across rail, inputs, selects, buttons, galleries, and dialogs so 13px–18px text scaling works live; fixed `.workbenchModeSwitch` `position: relative` and added a `MutationObserver` on `<html>` appearance attributes in `useSlidingPill` so switching to `Material` / `Geist` or collapsing the left rail never strands the active pill in the top-left corner; unified `studio.auto-tune.css` / `studio.auto-tune-config.css` radii to theme tokens; and changed `.singlePromptBox textarea` to `resize: none` to eliminate the unused bottom-right drag grip.

## [1.0.45] - 2026-12-08

### Changed
- **Compact Icon-Only Top-Right Utility Bar & Desktop Deduplication**: Converted `CommandKButton`, `TopUtilityActions` language switcher, and `AppearancePicker` (`variant="topbar"`) into uniform `isIconUtility` (`38px`) icon buttons with glass `Tooltip` hints and a bottom-right palette swatch badge (`iasAppearanceSwatchDot`) across workbench and galleries; moved desktop duplicate Connection/Settings and Login actions out of the top-right bar (`isMobileOnlyUtility`, kept on `<=760px` viewports) and added a matching `LogIn` button to `.collapsedRailBottom` in `src/studio/components/leftRail.jsx`.

## [1.0.44] - 2026-12-08

### Fixed
- **Wide-Locale Canvas Topbar Parity & Overflow Isolation (`<=1680px`)**: Added horizontal overflow isolation (`flex: 1 1 auto; overflow-x: auto`) on `.workbenchTopLeft` so left mode switches never slide beneath `.workbenchTopRight` / `Ctrl K` keycaps, expanded Canvas-mode compact topbar rules up to `1680px` so both Chinese (`1280px`) and English (`1440px`) viewports fit cleanly with dual side panels open, and hid redundant switch icons below `1360px` for English Canvas headers.

## [1.0.43] - 2026-12-08

### Fixed
- **1280px Canvas Guest Topbar Stacking & Shortcut Clipping**: Moved `.workflowViewSwitch` inline-flex layout rules directly into entry stylesheet `src/styles/studio.apple-refinement.css` so Canvas mode view switches stay strictly single-line without relying on lazy storyboard styles, prevented flex-shrink collapse on `.workbenchTopUtilityBtn` / `.commandKButton`, added a `<=1420px` label collapse for `.commandKButton`, and compacted Canvas-mode `Appearance` / `Settings` buttons (`data-action="top-settings"`) below `1360px` so the guest `Login` button and `Ctrl K` keycaps fit with zero clipping.
- **Inspiration Gallery Cached Thumbnail Hydration**: Added a `complete && naturalWidth > 0` hydration effect in `GalleryThumbnail` (`src/studio/components/galleryWorkspace.jsx`) so cached library thumbnails immediately clear `.isPending` without waiting for another load event.

## [1.0.42] - 2026-12-08

### Changed
- **Optical Neutral Studio Chrome & Light-Mode Baseline**: Updated `packages/theme/tokens.json`, `packages/theme/web.css`, `src/studio/storage/themeStorage.js`, and `src/styles/studio.apple-refinement.css` to adopt a calibrated neutral gallery light/dark palette (`#f3f5f8` light / `#0c0e12` dark) defaulting to light mode when no dark OS preference is active, replacing saturated rainbow/violet ambient blobs with crisp neutral surfaces and moderated blur saturation (`blur(16px) saturate(1.25)`).
- **Flat Solid Primary CTAs & Physical Surface Tiering**: Converted all 8 palette primary CTA definitions from plastic 180deg gradients and colored outer glows to clean solid accents with tactile contact shadows, removed glass blur from solid form inputs, and eliminated decorative top/edge sheen overlays in `src/ui/primitives.css`, `src/styles/studio.canvas-composer-ai.css`, and `src/ui/appearance-picker.css`.
- **Unified Four-Entry HTML Theme Alignment**: Added `<meta name="color-scheme" content="light dark" />` across `studio.html`, `index.html`, `login.html`, and `admin.html`; synced `src/studioLogin.js` and `src/studioAdmin.jsx` theme initialization with workbench preferences; removed the full-viewport grid and decorative circle from `src/styles/studio.login.css`; and replaced the isolated serif badge in `src/styles/studio.admin.css` with a unified sans-serif mark.
- **Four-Tier Typographic Hierarchy & Balanced Headings**: Normalized heavy `800`–`950` weights down to `500`–`700` across `studio.canvas-workspace.css`, `studio.composer-codex.css`, `studio.queue-progress.css`, `studio.first-run.css`, `studio.provider-settings.css`, and `studio.account-billing.css`, and added `text-wrap: balance` to headings in `studio.typography.css`.

### Fixed
- **1280px Compact Desktop Topbar Wrapping & Shortcut Clipping**: Added `761px`–`1360px` and `<=1290px` breakpoints in `src/styles/studio.apple-refinement.css` so Canvas mode switches stay single-line and the `Ctrl K` keycap pill renders without right-edge clipping on narrower laptop viewports.
- **Dialog Radius Consistency & Queue Warning Neutrality**: Bound `.studioModalPanel`, `.studioAuthDialog`, `.settingsDialog`, `.commandPaletteDialog`, `.studioToastCard`, and `.ui-ap-panel` radii cleanly to `--studio-radius-panel` / `--studio-radius-card` / `--studio-radius-control`, and replaced hardcoded violet in `.canvasQueueItem.unknown span` with semantic `--studio-warning`.

## [1.0.41] - 2026-12-07

### Added
- **Glisse (iOS 27) Liquid Glass Theme System & Centralized Design Tokens**: Added `src/ui/appearancePresets.js`, `src/ui/AppearancePicker.jsx`, lazy-loaded `src/ui/AppearancePickerPanel.jsx` + `src/ui/appearance-picker.css`, and updated `src/studio/storage/themeStorage.js` and `src/styles/studio.apple-refinement.css` to centralize 5 design languages (`glisse`, `glass`, `material`, `geist`, `atelier`), 8 accent palettes, and light/dark/system modes at `:root` while supporting cross-engine `appearance: base-select` styling.
- **Shared UI Primitives & Portal Glass Tooltip**: Added and integrated `Select`, `SearchField`, `Segmented`, and Portal-positioned `Tooltip` (`src/ui/Select.jsx`, `SearchField.jsx`, `Segmented.jsx`, `Tooltip.jsx`, `primitives.jsx`, `primitives.css`) across workbench, composer, modal, settings, and gallery controls without extra layout wrapper elements.

### Changed
- **Unified Top-Right Utility Bar & Streamlined Left Rail**: Introduced `src/studio/components/TopUtilityActions.jsx` to consolidate Quick Start Guide, Language toggle, Light/Dark theme toggle, and Appearance picker into the top-right utility bar of both the creation desk (`CreationDesk.jsx`) and galleries (`galleryWorkspace.jsx`), removed duplicate bottom-left desktop utility buttons in `leftRail.jsx`, added right-side tooltips for collapsed rail icons, hid zero-count history badges, and refreshed active navigation tinting.
- **Single-Generation Bottom-Anchored Form Layout & Parameter Header Parity**: Refactored desktop `SingleGenerationWorkspace` spacing in `studio.single-flow.css` and `studio.motion-polish.css` so the prompt textarea expands naturally and `autoTuneControlBar` + `singleActionBar` align cleanly with the bottom of the left rail account card, while unifying Provider/Configure and Image Model/Sync header rows.

### Fixed
- **Geist Square Radii, Canvas Mode Buttons, Rail Card Wrap & Gallery Header**: Removed hardcoded `.studioLayout` radius overrides and remaining pill `999px` radii (including `.composerParamFoldButton`, `.composerCountField`, and `.slidingPillThumb`) so Geist square tokens apply consistently across every view; neutralized legacy `.bottomComposerBar span` pill collisions on Canvas mode buttons in lazy-loaded `studio.canvas-composer-ai.css`; cleared residual `-webkit-line-clamp: 1` clipping on the empty `.sideChatCard` placeholder; removed the stray `.galleryWorkspaceHead` border/box-shadow in `studio.gallery-cards.css` and aligned the History Gallery back-to-workbench CTA with Inspiration Library (`primaryAction`).

## [1.0.40] - 2026-12-07

### Added
- **Guest-First Standalone Workbench & On-Demand Lazy Auth Modal**: Removed full-page login blocking on initial Standalone entry (`src/studio.jsx`, `useStudioAuthAndProviders.js`) so unauthenticated visitors enter the full creation workspace directly. Added lazy-loaded `StudioAuthDialog.jsx` + `src/styles/studio.auth-dialog.css` (registered in `check-css-cascade-map.mjs` with zero first-screen CSS growth) supporting sign in, registration, password reset, first-boot admin bootstrap, and an inline BYOK shortcut, triggering only on explicit login clicks or account-gated actions (platform credits, community publishing/reactions) while preserving active prompt drafts across login.
- **Guest Bring-Your-Own-Key (BYOK) Secure Proxy Channel (Go & Node Symmetry)**: Added scoped anonymous BYOK proxy support across `apps/server-go/internal/production` (`routes_auth.go`, `routes_proxy.go`, `routes_jobs.go`, `routes_static.go`, `server.go`, `storage.go`) and `scripts/image-agent-studio-history-service.mjs` using per-session `X-Studio-Guest-Id` (`^guest-[A-Za-z0-9_-]{12,64}$`) injected by `authStorage.js`, `aiGatewayClient.js`, `historyClient.js`, and `assetCache.js`. Guests with `apiKeySource: "manual"` (own Base URL + API key) can sync models (`/model-sync`), optimize/reverse/critique prompts (`/prompt/*`), and run full image/edit/video jobs + asset reads without registering.
- **Guest Isolation, Rate Limiting & Security Tests**: Isolated guest artifacts under `guest-sessions/<hash>` with 24h TTL cleanup (`cleanupExpiredGuestSessions`), enforced `guestGate` request/concurrency limits, blocked guest access to `/history` lists, `/session`, `/community-prompts`, `/auth/me`, and `platform`/`linked`/`legacy-env` server keys, and added `apps/server-go/internal/production/guest_byok_test.go` + `smoke-standalone-frontend.mjs` guest BYOK end-to-end coverage.

### Changed
- **Workbench Guest Entry & BYOK Onboarding**: Added a top-right workbench Login action (`CreationDesk.jsx`), left-rail guest indicator and sign-in trigger (`leftRail.jsx`), guest BYOK banner inside `settingsPanel.jsx`, automatic assistant provider linkage when saving the first manual BYOK provider (`useStudioAuthAndProviders.js`), and unauthenticated local-history/session fallbacks (`useStudioLibraryAndHistory.js`, `useRemoteGenerationSync.js`, `useDeskSnapshotHelpers.js`) eliminating spurious console `401` errors on boot.
- **Single-Generation Prompt Suggestion Card**: Added inline prompt suggestion preview with Replace, Use & Generate, and Dismiss controls in `SingleGenerationWorkspace.jsx` wired via `useDeskPanelProps.js`, `useDeskViewModels.js`, and bilingual `i18n.js` keys.

### Fixed
- **Browser-Verified Dialog Opacity & Confirm Checkbox Alignment**: Solidified `StudioAuthDialog` card and input surfaces in light/dark themes to prevent background bleed-through, and constrained `.generationConfirmSkipToggle` in `studio.generation-confirm-dialog.css` so the skip-confirmation label stays aligned on a single horizontal row.

## [1.0.39] - 2026-12-07

### Added
- **Global Stacked Toast Notification System (Lazy Top-Layer)**: Added `src/studio/util/toastBus.js` (with `toastBus.test.mjs`), `StudioToastBridge.jsx`, `StudioToastHost.jsx`, and `src/styles/studio.toast.css` (100% lazy-loaded, zero first-screen CSS overhead). Supports native `popover="manual"` Top-Layer promotion, upward 3-card spring stack from the bottom-right safe area, hover/focus expand with countdown pause, swipe-to-dismiss gesture, drawn SVG checkmark icon, and `ariaNotify` / `aria-live` assistive announcements wired across clipboard copy, template apply, favorite toggles, canvas node actions, PNG metadata import, AI auto-tune adoption, community publishing/withdrawal, new session, and theme switching.
- **Tactile Command K Entry & Sliding-Highlight Command Palette**: Added `CommandKButton.jsx` (Mac `⌘K` / Windows `Ctrl+K` 3D keycap depression, spring bounce, ripple feedback, and `<=760px` compact icon collapse) and upgraded `commandPalette.jsx` + `studio.command-palette.css` with a smooth spring highlight tracker, multi-token `<mark>` search highlighting, unified group aggregation, opaque high-contrast surface, and an `Esc` keycap dismiss button.
- **Spring Sliding Pill Switches & Morphing Checkmark Copy Button**: Upgraded `workbenchSwitches.jsx` (`WorkbenchModeSwitch`, `WorkflowModeSwitch`, `WorkflowViewSwitch`) and `AutoTunePanel.jsx` 3-segment mode switcher with `ResizeObserver`-synced spring pill thumbs and roving arrow-key navigation; upgraded `CopyTextButton` (`studioModal.jsx`) with morphing copy-to-drawn-check SVG feedback and soft sheen sweep.

### Changed
- **First-Screen CSS & Component Lazy Splitting**: Split `AutoTuneCritiqueCard.jsx`, `AutoTuneConfigBody.jsx`, and `StudioLightbox.jsx` (with their stylesheets) into lazy-loaded chunks while adding global `:focus-visible` rings, 90ms tactile active press feedback, `text-wrap: balance`, scroll-driven fade affordances (`@supports (animation-timeline: scroll())`), and refined gallery card hover elevation — keeping entry CSS under budget (`726.69 kB <= 710 KiB`) and entry JS lighter (`347.21 kB`).
- **Streamlined Provider Setup**: Simplified the Add Provider modal with single-select quick presets and optional auto-naming (`settingsPanel.jsx`).

### Fixed
- **Mobile Navigation Drawer, Storyboard/Canvas Overlap & Accessibility Polish**: Excluded `:not(.mobileOpen)` in `studio.canvas-workspace.css` (`@media (max-width: 900px)`) so mobile `375px` drawers render all navigation, project, and preference controls cleanly without the stray top square; docked `.canvasAutoTuneDock` to the top-right safe zone on Canvas view and hid it on Storyboard view so `.canvasViewToolbar` and batch action buttons are never occluded; padded `.workflowEmpty` above the floating composer and softened disabled `Batch Video` styling; removed duplicate `<select>` dropdown arrows on Chromium; unified high-contrast `--studio-on-primary` text on solid primary buttons in dark mode; stabilized `AutoTuneControlBar` segmented switch width across expand states; and moved theme-switch toast dispatch out of React's `setTheme` updater to eliminate render-phase state update warnings.

## [1.0.38] - 2026-12-06

### Fixed
- **Widescreen Single-Generation Control Column Height Fit**: Compacted the Quick Generate (`SingleGenerationWorkspace`) control column for `900px` widescreen viewports by rendering `AutoTuneControlBar` in compact full-width 3-segment mode, removing collapsed `.singleAdvancedParams` grid gap leakage, and tightening vertical control spacing (`@media (min-width: 1041px) and (max-height: 940px)`) so desktop single-generation controls fit without internal scrollbars.

## [1.0.37] - 2026-12-06

### Added
- **Continuous Work & AI Multimodal Critique Auto-Tune Loop**: Added `POST /studio-api/prompt/critique` across `apps/server-go` and Node compat service (with `/studio-api/agent/context` `endpoints.critiquePrompt`, automatic plain-text retry fallback with `visionUsed: false` when upstream chat endpoints reject image inputs, and richer ratio/quality context in `POST /studio-api/prompt/optimize`), alongside `useAutoTuneSession`, `AutoTunePanel`, and `src/styles/studio.auto-tune.css` (`@layer components`, zero `!important`) for single-view and multi-round continuous auto-tuning with lineage `parentId` canvas chaining, persisted preferences (`image-agent-studio:auto-tune-prefs:v1`), and per-node/per-shot one-click critique.
- **Illustrated Open-Source Image, Community & Video Libraries**: Generated 44 original visuals converted into 88 WebP assets (`public/image-library/{cases,inspirations,videos}` and `thumbs/`), expanded `public/cases.json` to 12 featured official templates and 14 illustrated `videoInspirations` (synced across Go, Node, and client runtimes), curated 18 illustrated community inspirations across all 9 categories in `public/inspirations.json`, and updated `VideoInspirationCard`, `media.jsx`, `check-public-data.mjs`, and `package-release.mjs`.

### Changed
- **Motion, Transition & Render Isolation Polish**: Added `src/styles/studio.motion-polish.css` inside `@layer workbench` (zero `!important`, `0fr -> 1fr` `.singleAdvancedCollapse` with `inert`, `@starting-style` dialogs/queue transitions, async image fade-in, touch action visibility, and `prefers-reduced-motion`), stabilized `updateLayoutSections` via `useCallback`, isolated live queue timers to `loading` state / `generationStatus.jsx`, and wrapped six heavy panels in `React.memo`.
- **Localized Open-Source Attribution**: Replaced `"Community template"` placeholders with localized CC BY 4.0 labels (`"开源精选 · CC BY 4.0"` / `"开源视频模板 · CC BY 4.0"`) with bilingual mapping in `src/studio/util/templates.js` and `src/studio/components/galleryWorkspace.jsx`.

### Fixed
- **Assistant Channel, Billing Decoupling & Prompt Integrity**: Honored `STUDIO_PROVIDER_CHAT_MODEL` in non-manual modes, added missing `rt.ProviderType` in Go `routes_proxy.go` `postJSON` (`X-Goog-Api-Key`), added `gpt-5.5` -> `gpt-4o-mini` 400/404 fallback, decoupled Auto-Tune `platformBlocked` checks onto `promptAssistantSettings?.apiKeySource === 'platform'`, fixed `loadDockLayout` `{ x: null, y: null }` zero-coercion, preserved standalone auto-tune prompt suffixes in `generationConfirmDialog.jsx`, skipped `fetch()` on `blob:`/`data:` URLs during critique compression, and reused loaded DOM/authorized `persistedUrl` assets cleanly.

## [1.0.36] - 2026-11-30

### Fixed
- **Folded Composer Hover Stability**: Removed conflicting `translateX(-50%)` transform overrides on `.bottomComposerBar.isFolded` and `:hover` (`src/styles/studio.composer-conversation.css`, `src/styles/studio.composer-layout.css`) plus horizontal jump in `@keyframes codexComposerIn` (`src/styles/studio.composer-codex.css`).
- **Storyboard Card Media & Batch Check Alignment**: Wrapped storyboard shot media in `.workflowShotMediaWrap`, scoped index badge styling to `.workflowShotIndex` instead of generic `> span` (`ProtectedStudioImage`), filled `.protectedStudioImage` cleanly to 100% (`src/studio/components/workflowStoryboard.jsx`, `src/styles/studio.workflow-board.css`), and fixed `formatUserPrompt` (`src/studio/generation/promptComposition.js`) to strip single-line `Root prompt: ... 提示词:` wrappers.
- **Expanded Parameter Shelf & Empty State Grid Rows**: Unified `workflowBoardMode` and `canvasFlowMode` row tracks in `src/styles/studio.apple-refinement.css`, freed `.composerParamShelf.isExpanded` from forced `grid-row: 4 !important` and tight `40px` locks (`src/styles/studio.composer-codex.css`, `src/styles/studio.composer-state-polish.css`), and preserved full `15px` collapse toggle icons and `28px` selects.
- **Queue Dock Free Drag & Flush Right Rail**: Scoped default right-aligned `.canvasQueueDock` rules with `:not(.isPositioned)` so dragged positions stick freely, and aligned `.referenceSidePanel.isOpen` flush to `top: 0` with a matching `52px` `.referenceSideHead` divider (`src/styles/studio.workstation-shell.css`).
- **Single-Row Prompt Card Footer & Gallery Framing**: Unified `.communityPromptStats` and `.caseTileActions` inside `.promptCardFooter` (`src/studio/components/galleryWorkspace.jsx`, `src/styles/studio.gallery-cards.css`), refined main stage framing around featured previews (`src/styles/studio.single-flow.css`), and tightened typographic weights.

## [1.0.35] - 2026-11-30

### Fixed
- **Production CSS `@layer` Cascade Order & Cache-Busting Hash Remap**: Preserved the explicit `@layer mobile-canvas-composer,tokens,base,components,utilities,workbench;` declaration at the head of all `@layer`-containing production CSS bundles in `scripts/lib/cssShadowDedupe.mjs` (enforced by `scripts/check-studio-build-base.mjs`) and updated `vite.config.js` (`studioCssShadowDedupe`) to emit fresh content-hashed `.css` filenames and rewrite HTML/JS chunk references so CDN/browser immutable caches always invalidate cleanly.
- **Workstation Layout & Queue Dock Polish**: Restored desktop folded composer geometry (`92px` action column and `42x42` non-overlapping buttons in `src/styles/studio.composer-codex.css`), restored left-aligned primary rail navigation labels (`justify-content: flex-start` in `src/styles/studio.polish-legacy.css`), and constrained `.canvasQueueClearDone` and `.canvasQueueConcurrencySelect` (`26px` height, `white-space: nowrap` in `src/styles/studio.queue-progress.css`) so queue actions stay single-line.

### Attribution
- **Source Author Metadata (`ohlao`)**: Added internal source attribution (`package.json`, `LICENSE`, HTML `<meta name="author" content="ohlao" />`, and core frontend/Go/service source files).

## [1.0.34] - 2026-11-30

### Highlights (Creators & Self-Hosters)
- **Zero-Config Pure-Go Runtime & Desktop App**: Ships a static `CGO_ENABLED=0` Go backend (`apps/server-go`) with embedded SQLite WAL and a zero-Electron Edge WebView2 Windows Desktop launcher (`apps/desktop-go`, portable `data/` / `portable.flag`, `Ctrl + Shift + D` local/remote hot-switching).
- **Prebuilt Multi-Arch GHCR Container & 2-Question Quickstart**: Run `ghcr.io/margetrp-hub/image-agent-studio:latest` (`linux/amd64` + `linux/arm64`) out of the box with hardened read-only rootfs defaults, Bash & PowerShell snippets, and dedicated `ops:self-check:quickstart` / `ops:upgrade:quickstart` commands.
- **Canvas, Onboarding, Storyboard, Model Sync & Accessibility Polish**: Fixed the infinite 800ms canvas autosave echo flicker and stripped internal `Root prompt:` continuation wrappers from visible cards/inputs/history via `formatUserPrompt`, eliminated desktop folded composer clipping and collapsed-history blank voids, refined storyboard scene cards (`addNextShot` helper card + translucent selection controls), moved & deduplicated History detail prompts (`#1–#N` batch merge with unobscured action rows), added window-focus/visibility throttled model auto-sync + deduplicated provider/gateway model lists (`black-forest-labs/flux.1-dev`, `openai/sora-2`, `gpt-4o-image`, `imagen`, etc.), crisp dashed lineage connectors with `节点续写 / Canvas branch` badge, `>= 36px` mobile touch targets with drawer & Focus Trap support across 5 dialogs (`FirstRunGuide`, `SettingsPanel`, `CompareOverlay`, `GenerationConfirmDialog`, `RegenerateDialog`, `CommandPalette`), macOS `⌘` hotkey adaptation, and clear `(Standalone / 仅独立服务)` onboarding source hints.

<details>
<summary>Engineering, Security & Architecture Details (click to expand)</summary>

#### Architecture & CSS Governance
- **End-to-End Domain Props Contracts & Bidirectional AST Verification**: Consolidated `CreationDesk` dependencies into 5 orthogonal domain bundles and `GalleryWorkspacePanel` into 4 bundles plus translator `t` (`src/studio/state/deskPropsContract.js`), aligned `CanvasPlane` 6-bundle keys with `buildDeskPanelProps` and validated `derived` keys statically, eliminated cross-module spread name collisions and non-static bypasses in `scripts/check-frontend-symbols.mjs` (backed by failure-path AST unit tests in `scripts/check-frontend-symbols.test.mjs`), refactored `useDeskSnapshotHelpers` & `useDeskSessionSync`, and preserved three-layer `StudioErrorBoundary` redaction.
- **Full-Workstation 6-`@layer` CSS Cascade & Order-Safe Build Deduplication**: Registered `@layer mobile-canvas-composer, tokens, base, components, utilities, workbench;` in `src/studio.css` (**1,672 lines**), enforced all **40** workstation stylesheets (`19` entry + `21` lazy/component files) inside named `@layer`s (rejecting anonymous `@layer {}` blocks, ignoring `@keyframes` frames, and enforcing BOM checks across 4 standalone stylesheets via `scripts/check-css-cascade-map.mjs`), and extracted `scripts/lib/cssShadowDedupe.mjs` for `vite.config.js` to prune dead declarations in place across non-adjacent `@media` blocks while strictly preserving CSS cascade order and progressive `clamp(`/`dvh` fallbacks (`build:studio` entry CSS **713.91 kB** / `713,914` bytes under `710 KiB` gate; entry JS **305.05 kB** / `305,045` bytes).
- **Static, Unit, Accessibility & Doc Gates**: Verified **156** JS/JSX files & **56** component prop contracts (`0` issues), **1,356** literal `t()` calls & **118** bare-Chinese-guarded files (`check:i18n`, including translated CC BY 4.0 gallery attribution & History alt text), **72** unit tests across **26** suites with automatic test-registry & declared-dependency AST parity enforcement (`npm test` + `check:repo`), **55** Markdown files for encoding, relative links, inline HTML `<img>`/`<a>`, `#anchor` headings & closed code fences (`check:docs`), accessible mobile drawer & `CommandPalette`/modal dialogs (`role="dialog"`, `aria-modal`, `Escape`, Focus Trap via `src/studio/util/focusTrap.js`), `102px`–`108px` English 390px topbar clearance, `galleryWorkspace` & `workflowStoryboard` layout polish, and Playwright performance/mobile (ZH & EN)/English-parity/canvas-composer/storyboard smoke suites.

#### Go Server, SQLite WAL & Desktop Hardening
- **Zero-Config Loopback Guard, Standalone Bootstrap & WAL Concurrency (`apps/server-go` & Node Compat)**: Separated `closeMu sync.RWMutex` from `writeMu sync.Mutex` over WAL `readDB` (`query_only(1)`) with `Ping` routed to `s.reader()` and shared `secrets.KeySize` checks (`TestStoreWALReadPoolAndNonBlockingReadsUnderWriteLock`), added **Loopback Container Guard** + persistent `.local-workspace-token` (`0600`) + CIDR `TrustedProxies` + `Set-Cookie` attribute stripping across both Go & Node `local` runtimes (plus `login.html` instant hash scrub & auto-unlock), added atomic first-admin `BootstrapAdmin` (`POST /studio-api/auth/bootstrap`, `STUDIO_BOOTSTRAP_TOKEN` gate & `studio-server -create-admin` CLI), `120 MiB` (`125829120`) body cap with `88 MiB` Base64-safe video share limit (`share.js` + `gallery.shareAssetTooLarge`), strict MP4 (including 64-bit `largesize` `boxSize == 1` size bounds & `boxEnd` truncation) + WebM TLV checks (`detectSupportedVideoMIME`), `netguard` URL checks on stored results + tested 60s `readJSONBody` deadlines, symmetric `refundPending`/active-job preservation (`dispatching`, `image`, `video`) across `ReadJobs` & `WriteJobs` in both Go and Node (`scripts/studio-service/networkSecurity.js`), and full test coverage across all **18** `server-go` packages (including `studioengine/engine_test.go` `BeginShutdown()` and `cmd/studio-server/main_test.go`).
- **Desktop & DevOps Reliability (`apps/desktop-go` & Ops)**: Added `DataDir`-scoped Win32 single-instance Mutex + `.desktop-instance.pid` verification, `checkRemoteOrigin` bridge handler + cached `_URL` initScript origin guard (`5` tested `desktop-go` packages), `STUDIO_BASE_PATH`/`STUDIO_BIND_HOST`-aware `ops-self-check.mjs`, strict `STUDIO_ENV_FILE` validation, CSPRNG PowerShell examples, `CONTRIBUTING.zh-CN.md`, Alpine `apk upgrade --no-cache` across main & Lite Dockerfiles, `stop_grace_period: 20s`, and env-isolated regex-validated `push`/`workflow_dispatch` release tags in `release-go.yml` & `publish-lite.yml`.

</details>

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

[Unreleased]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.39...HEAD
[1.0.39]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.38...v1.0.39
[1.0.38]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.37...v1.0.38
[1.0.37]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.36...v1.0.37
[1.0.36]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.35...v1.0.36
[1.0.35]: https://github.com/margetrp-hub/image-agent-studio/compare/v1.0.34...v1.0.35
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
