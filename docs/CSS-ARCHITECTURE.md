# Studio CSS Architecture & Cascade Governance

## Three-Layer Style Model

Image Agent Studio organizes styles across three explicit layers:

1. **Design Tokens & Primitives (`packages/theme/`, `src/ui/primitives.css`)**
   Shared color palette (`Atelier Slate`), radius, spacing, elevation, and light/dark CSS custom properties.
2. **Workstation Entry Shell (`src/studio.jsx` ordered imports)**
   Starts with base `./studio.css`, applies component/surface overrides across consolidated domain stylesheets (`studio.composer-*.css`, `studio.canvas-workspace*.css`, `studio.reference-panel.css`, `studio.workstation-shell.css`, `studio.apple-refinement.css`, `studio.single-flow.css`), and closes with `./styles/studio.typography.css`.
3. **Feature-Owned Lazy Chunks**
   Dialogs and secondary workspaces (`firstRunGuide`, `settingsPanel`, `galleryWorkspace`, `workflowStoryboard`, `historyView`, `compareOverlay`, `commandPalette`, `accountBillingDialog`, `generationConfirmDialog`, `regenerateDialog`, `inspirationUploadDialog`, `providerLibrary`) import their own stylesheets so first-screen CSS stays small.

## Automated Guardrails

- **Build-Time AST Deduplication (`vite.config.js` `studioCssShadowDedupe`)**: Parses the bundled entry CSS with `postcss` and `lightningcss` to strip shadowed duplicate declarations while preserving progressive fallbacks (`dvh`/`svh`/`lvh`/`color-mix()`/`env()`).
- **Bundle Budget Gate (`scripts/check-studio-build-base.mjs`)**: Locks production entry CSS (`<= 820 KB`) and verifies lazy modal/gallery selectors never leak into the entry stylesheet.
- **Cascade & Debt Ceiling Gate (`scripts/check-css-cascade-map.mjs`)**: Enforces exact import ordering in `src/studio.jsx`, selector ownership boundaries, and per-file line / `!important` debt ceilings.

## Contribution & `v1.1.x` Evolution Rules

- Add new component styles to a feature-owned CSS file rather than appending overrides to legacy composer sheets.
- Never use `!important` for routine spacing or typography tuning; prefer specific component class scopes or tokens.
- For `v1.1.x`, incrementally fold legacy `.composer-*` override sheets into explicit CSS `@layer` buckets (`tokens`, `base`, `components`, `overrides`) while driving `!important` counts monotonically down via `check-css-cascade-map.mjs`.
- Run `npm run check:css && npm run check:studio-build` after every stylesheet edit.
