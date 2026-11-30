# Studio CSS Architecture & Cascade Governance

## Six-Layer Explicit `@layer` Model

Image Agent Studio organizes styles across explicit CSS cascade layers and consolidated physical stylesheets (zero `@import` forwarding buckets and zero top-level unlayered rules across all 40 workstation stylesheets):

1. **Design Tokens, Base & Component Foundations (`packages/theme/`, `src/ui/primitives.css`, `src/studio.css`)**
   Declares the deterministic master layer order on line 1 of `src/studio.css`:
   `@layer mobile-canvas-composer, tokens, base, components, utilities, workbench;`
   `mobile-canvas-composer` precedes the others so its `!important` responsive overrides outrank `@layer workbench` in the inverted `!important` cascade order, while all token, reset, component, and utility foundations reside in their explicit layers with zero CSS `@import` statements under `src/`.
2. **Workstation & Component Styles (`src/studio.jsx` 19 entry + 21 lazy/component `@layer` stylesheets)**
   Starts with `./studio.css`, wraps all 18 domain override stylesheets in `@layer workbench`, wraps `src/ui/primitives.css` in `@layer components`, and wraps all 20 component/lazy stylesheets (`studio.gallery-workspace-base.css`, `studio.gallery-cards.css`, `studio.workflow-board.css`, `studio.provider-settings.css`, `studio.first-run.css`, `studio.modal.css`, etc.) across explicit layers — **40** audited workstation stylesheets with zero top-level unlayered rules.
3. **Feature-Owned Lazy Chunks**
   Dialogs and secondary workspaces (`firstRunGuide`, `settingsPanel`, `galleryWorkspace` including `studio.gallery-workspace-base.css`, `workflowStoryboard`, `historyView`, `compareOverlay`, `commandPalette`, `accountBillingDialog`, `generationConfirmDialog`, `regenerateDialog`, `inspirationUploadDialog`, `providerLibrary`) load their own `@layer`-wrapped stylesheets on demand so first-screen CSS stays compact.

## Automated Guardrails

- **Source-Level & Build-Time AST Deduplication**: Cross-file shadowed declaration pruning keeps source files clean, and `vite.config.js` (`studioCssShadowDedupe`) merges identically named `@layer` blocks, strips UTF-8 BOMs, recursively parses both `@layer` and `@media` containers with `postcss`, removes shadowed declarations, and minifies via `lightningcss` while preserving progressive fallbacks (`dvh`/`svh`/`lvh`/`color-mix()`/`env()`/`clamp()`).
- **Bundle Budget Gate (`scripts/check-studio-build-base.mjs`)**: Locks deduplicated production entry CSS (`<= 710 KB`), checks zero UTF-8 BOM residuals across built CSS assets, and verifies lazy modal/gallery selectors (`settingsOverlay`, `galleryWorkspacePanel.inspirationWorkspace`, `galleryLicenseLine`, `regenerateDialogBackdrop`) never leak into the entry stylesheet.
- **Cascade, `@layer` & Debt Ceiling Gate (`scripts/check-css-cascade-map.mjs`)**: Enforces exact import ordering in `src/studio.jsx`, zero `@import` directives across `src/**/*.css`, zero UTF-8 BOMs and zero top-level unlayered rules across all **40** workstation stylesheets (`19` entry + `21` component/lazy), every `@layer` name registered in `src/studio.css`, selector ownership boundaries, and monotonically ratcheted per-file line / `!important` debt ceilings (`src/studio.css <= 1690` lines).

## Contribution & `v1.1.x` Evolution Rules

- Add new component styles to a feature-owned lazy CSS file (or inside `@layer workbench` in the matching domain stylesheet) rather than appending unlayered overrides.
- Never use `!important` for routine spacing or typography tuning; prefer specific `@layer` ordering, component class scopes, or tokens.
- Keep all base reset/token declarations inside `@layer tokens` and `@layer base` (`src/studio.css`), and drive legacy `@layer workbench` `!important` debt monotonically downward via `check-css-cascade-map.mjs`.
- Run `npm run check:css && npm run check:studio-build` after every stylesheet edit.
