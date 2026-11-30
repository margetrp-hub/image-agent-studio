# Provider Adapters

Image Agent Studio is provider-neutral. The workstation owns the creative workflow, while adapters describe how a provider exposes models, credentials, request routes, and response formats.

The current runtime is intentionally conservative:

- Text-to-image: `POST /v1/images/generations`
- Image edit and Mask: `POST /v1/images/edits`
- Prompt helper & reverse prompt: `POST /v1/chat/completions`
- Model sync: `GET /v1/models` (or `/v1beta/models` for Gemini native)
- Native Gemini image generate/edit: `POST /v1beta/models/{model}:generateContent`
- Asynchronous video generation: `POST /v1/videos` (OpenAI), `POST /v1/videos/generations` (xAI), or `POST /v1/video/generations` (NewAPI/task gateways)

Adapters should normalize provider-specific behavior into that small contract whenever possible. If a provider needs a different upload shape, queue API, video job API, or pricing metadata, add that logic inside the adapter layer instead of leaking provider-specific code into the main workstation UI.

Two adjacent boundaries protect the adapter layer:

- `src/studio/generation/executor.js` owns route labels and queued generation-job payloads.
- `apps/server-go/internal/production/config.go` (alongside compatibility `scripts/studio-service/config.js`) owns server-side environment aliases, `netguard` SSRF validation, and deployment defaults.

## Current Adapter Families

All **9** registered UI provider IDs (`official-openai`, `openai-compatible`, `xai-compatible`, `gemini-compatible`, `newapi-compatible`, `sub2api-compatible`, `nano-banana-compatible`, `video-compatible`, and `gateway-account`) map to these documented adapters (including the 7 one-click onboarding presets in `src/studio/providers/presets.js`, with OpenRouter routing through `openai-compatible`).

> **UI 9 IDs vs Server 6-Type Allowlist**: Go `NormalizeProviderType` (`apps/server-go/internal/production/config.go`) and Node `PROVIDER_TYPES` (`scripts/studio-service/providerProfiles.js`) enforce an explicit 6-type allowlist (`openai-compatible`, `newapi-compatible`, `sub2api-compatible`, `gemini-compatible`, `xai-compatible`, `video-compatible`). Browser-side aliases such as `official-openai`, `nano-banana-compatible`, and `gateway-account` normalize to `openai-compatible` on the server (with model-aware `/v1/chat/completions` dispatch for multimodal chat-image families). Adding a brand-new server protocol family requires updating both server allowlists alongside frontend registration.

- [Upstream isolation rules](./upstream-isolation.md)
- [Compatibility profiles](./compatibility-profiles.md)
- [OpenAI-compatible](./openai-compatible.md)
- [Google Gemini native](./gemini.md)
- [NewAPI-compatible](./newapi.md)
- [Sub2API-compatible](./sub2api.md)
- [xAI / Grok-compatible](./xai-compatible.md)

## Rules

- Do not persist raw API keys in `localStorage`, `records.json`, `session.json`, `jobs.json`, or generated asset metadata.
- Prefer same-origin deployment so the browser calls the Studio domain and Nginx forwards requests to the provider.
- Keep `/v1/images/generations` and `/v1/images/edits` as the default image paths for compatible providers.
- Treat `/v1/responses` image generation as an explicit compatibility mode only.
- Keep provider-specific model names, route transforms, headers, and retry semantics inside adapters.

## How to Add a New Provider Adapter (3-Step Developer Guide)

1. **Register preset, UI metadata & i18n copy**: Add optional onboarding preset defaults in `src/studio/providers/presets.js`, register UI capability metadata in `src/studio/providers/registry.js`, wire frontend adapter normalization and dispatch in `src/studio/providers/adapters.js` and `src/studio/providers/dispatch.js`, add localized display strings in `src/studio/i18n.js`, and document its request/response shape in `docs/adapters/compatibility-profiles.md`.
2. **Map request/response, server allowlists & security boundaries**: Update browser-direct / gateway normalization and parsing in `src/gateway/imageAdapters.js` (and `src/aiGatewayClient.js`). If your adapter introduces a distinct server-side protocol family (rather than aliasing to `openai-compatible`), register its type ID in **both** Go `NormalizeProviderType` (`apps/server-go/internal/production/config.go`) and Node `PROVIDER_TYPES` (`scripts/studio-service/providerProfiles.js`), then update `apps/server-go/internal/provider/model_protocol.go`, `apps/server-go/internal/provider/dispatch.go`, and `apps/server-go/internal/production/generation_exec.go`. Outbound Go requests **must** use `netguard.NewSafeHTTPClient` / `ValidateOutboundURL`, and API keys must never be persisted to snapshots, records, or backups.
3. **Add contract & security tests**: Cover preset, protocol, and boundary edge cases in `src/studio/providers/presets.test.mjs`, `scripts/check-provider-dispatch.mjs`, `scripts/check-provider-protocol-contract.mjs`, and `apps/server-go/internal/production/hardening_test.go`, then run `npm run check:fast && npm run check:providers && npm run check:provider-protocols`.
