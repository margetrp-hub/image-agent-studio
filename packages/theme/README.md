# Theme Tokens

`packages/theme` is the shared visual contract for Image Agent Studio clients.

The goal is to keep the web workstation, the Edge WebView2 Windows desktop app (`apps/desktop-go`), and the standalone Admin console visually unified without coupling them to a single CSS file.

## Source Of Truth

- `tokens.json` stores semantic design tokens.
- `web.css` maps those tokens to Web/Desktop CSS custom properties (`@layer tokens`).
- Product components should prefer `--studio-*` semantic token names over raw hex colors and one-off spacing.

## Token Layers

- Core primitives: spacing, radius, stroke, type scale, and motion.
- Semantic color: app background, canvas, surface, text, border, accent, status, and overlay.
- Product semantics: composer, canvas link, reference panel, queue, prompt card, and generation status.

## Client Mapping

- Web / Standalone Admin / Desktop (`apps/desktop-go` WebView2): consume `packages/theme/web.css` CSS custom properties; React primitives live in `src/ui/` and interactive controls use Radix UI.

Token names stay stable across theme modes (`light` and `dark`) and desktop/web packaging targets.
