# Compatibility Profiles

These profiles describe how common gateway families should be attached without changing the workstation core.

## Sub2API

- Preferred provider id: `gateway-account` when using the account/key service.
- Manual fallback: `openai-compatible` when a single key and public `/v1` endpoint are provided.
- Compatibility surface: existing deployment paths, storage keys, and systemd names may keep `image-sub2api-studio` until data is intentionally migrated.
- Do not add new Sub2API branches to `studio.jsx`; add account behavior in the gateway client or service layer.

## NewAPI

- Preferred provider id: `newapi-compatible`.
- Required routes: `/v1/models`, `/v1/images/generations`, `/v1/images/edits`.
- Video route: task-style `/v1/video/generations` when enabled.
- Common breakage: channel group has no image permission, `/v1/models` returns an empty list, or image requests are accidentally routed to `/v1/responses`.
- Required smoke test: `npm run smoke:newapi:route`.

## CPA Image-Style Consoles

- Preferred provider id: `openai-compatible` unless the gateway exposes a unique queue or model schema.
- Useful UI ideas: compact settings, request list, queue controls, explicit test/sync action.
- Implementation rule: copy the interaction pattern, not code, screenshots, or data.
- If CPA introduces a unique request shape, add it as a new provider adapter and smoke test.

## xAI / Grok-compatible

- Preferred provider id: `xai-compatible`.
- Image route: `/v1/images/generations` with the minimal `model`, `prompt`, and `n` body.
- Video route: `/v1/videos/generations`, followed by `/v1/videos/{id}` and `/v1/videos/{id}/content`.
- Normalize `request_id`, `done`, and nested `video.url` before the UI consumes the result.
- Do not send generic OpenAI `size` or `quality` fields to the tested image route.
- Keep `STUDIO_PROVIDER_API_KEY` server-side for standalone deployments.

## Codex2API / ChatGPT-to-API Gateways

- Preferred provider id: `openai-compatible` only when the gateway exposes stable `/v1/images/generations` and `/v1/images/edits`.
- Do not assume `/v1/responses` can generate images; keep it as explicit compatibility mode.
- Common breakage: account group does not enable image generation, upstream origin restrictions, or streaming-only responses without image payloads.
- If the gateway requires account binding, websocket binding, or nonstandard headers, isolate that in adapter/client code.

## Sub2API Compatible Key Profile

- Preferred provider id: `sub2api-compatible` (single API key against a Sub2API `/v1` deployment) or `gateway-account` (logged-in account service).
- Required routes: `/v1/models`, `/v1/images/generations`, `/v1/images/edits`, plus `/v1/chat/completions` when prompt optimization is used.
- Behavior note: keeps manual API keys in session storage or server-side encrypted envelopes while delegating billing and quotas to Sub2API.

## Nano Banana / Multimodal Chat Image Gateways

- Preferred provider id: `nano-banana-compatible`.
- Image & edit route: `/v1/chat/completions` with multimodal user parts (`text` + optional `image_url` data URLs for references/masks) resolved by `openai-chat-images`.
- Common breakage: stripping data-URL parts or forcing `/v1/images/generations` on chat-image models.

## Task-Style Video Gateways

- Preferred provider id: `video-compatible`.
- Video route: async task submission via `/v1/video/generations` (`newapi-task-video`) followed by polling until completion; xAI/Grok endpoints should instead use `xai-compatible` (`/v1/videos/generations`).
- Behavior note: server-side adapters validate fetched video binaries (MP4 `ftyp` / WebM `webm` EBML DocType headers) before persisting local media assets.

## Acceptance Rule

A gateway update is acceptable only when these remain true:

- normal text-to-image does not use `/v1/responses`;
- reference image and Mask flows use the edit route;
- manual API keys do not enter durable history, queue, or image metadata;
- the main UI does not gain provider-specific branches;
- `npm run check:boundaries` and `npm run check:providers` pass.
