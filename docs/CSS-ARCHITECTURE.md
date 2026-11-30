# Studio CSS Architecture & Cascade Governance

## Three-Layer Style Model

Image Agent Studio organizes styles across explicit cascade layers and consolidated physical stylesheets (zero `@import` forwarding buckets):

1. **Design Tokens & Primitives (`packages/theme/`, `src/ui/primitives.css`, `@layer tokens`)**
   Shared color palette (`Atelier Slate`), radius, spacing, elevation, and light/dark CSS custom properties declared at the base `@layer tokens, base, components, utilities;` order inside `src/studio.css` (all four layers populated: `@layer tokens`, `@layer base`, `@layer components`, and `@layer utilities`, with zero CSS `@import` statements across all files under `src/`).
2. **Workstation Entry Shell (`src/studio.jsx` 19 ordered physical imports)**
   Starts with `./studio.css` (`@layer tokens` / `@layer base`), applies component/surface rules across direct domain stylesheets (`studio.canvas-workspace.css`, `studio.composer-*.css`, `studio.reference-panel.css`, `studio.workstation-shell.css`, `studio.composer-state-polish.css`, `studio.apple-refinement.css`, `studio.single-flow.css`), and closes with `./styles/studio.typography.css` as the final workstation typography convergence layer.
3. **Feature-Owned Lazy Chunks**
   Dialogs and secondary workspaces (`firstRunGuide`, `settingsPanel`, `galleryWorkspace`, `workflowStoryboard`, `historyView`, `compareOverlay`, `commandPalette`, `accountBillingDialog`, `generationConfirmDialog`, `regenerateDialog`, `inspirationUploadDialog`, `providerLibrary`) import their own stylesheets so first-screen CSS stays small.

## Automated Guardrails

- **Source-Level & Build-Time AST Deduplication**: Cross-file shadowed declaration pruning keeps source files clean, and `vite.config.js` (`studioCssShadowDedupe`) parses the bundled entry CSS with `postcss` and `lightningcss` to strip remaining shadowed duplicates while preserving progressive fallbacks (`dvh`/`svh`/`lvh`/`color-mix()`/`env()`/`clamp()`).
- **Bundle Budget Gate (`scripts/check-studio-build-base.mjs`)**: Locks production entry CSS (`<= 740 KB`) and verifies lazy modal/gallery selectors never leak into the entry stylesheet.
- **Cascade & Debt Ceiling Gate (`scripts/check-css-cascade-map.mjs`)**: Enforces exact import ordering in `src/studio.jsx`, zero `@import` directives across `src/**/*.css`, populated 4-layer `@layer tokens, base, components, utilities;` architecture in `src/studio.css`, selector ownership boundaries, and monotonically ratcheted per-file line / `!important` debt ceilings (entry stylesheets pruned from 7,797 down to **1,261** `!important` declarations).

## Contribution & `v1.1.x` Evolution Rules

- Add new component styles to a feature-owned CSS file rather than appending overrides to legacy composer sheets.
- Never use `!important` for routine spacing or typography tuning; prefer specific component class scopes or tokens.
- Place reset/token foundations inside `@layer tokens` and `@layer base` (`src/studio.css`), and keep unlayered override sheets driving `!important` counts monotonically down via `check-css-cascade-map.mjs` before migrating legacy `.composer-*` components into `@layer components`.
- Run `npm run check:css && npm run check:studio-build` after every stylesheet edit.
