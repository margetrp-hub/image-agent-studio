# Google Gemini Native Adapter (`gemini-compatible`)

Image Agent Studio natively supports Google Gemini multimodal image generation models (such as `gemini-3.1-flash-image` and `gemini-2.5-flash-image`) without requiring an OpenAI-compatibility translation proxy.

## Configuration

In the First-Run Guide or Settings modal:

1. Select the **Google Gemini** preset (`providerType = gemini-compatible`).
2. Enter base URL: `https://generativelanguage.googleapis.com` (or a compatible reverse-proxy root; any pasted `/v1beta/models/...` suffix or `?key=` query string is stripped automatically).
3. Enter your Gemini API key.

## Protocol Dispatch

- **Generation & Reference Editing**: Dispatches `POST /v1beta/models/{model}:generateContent` with `responseModalities: ["TEXT", "IMAGE"]` (or `IMAGE`) and `imageConfig` (`aspectRatio`, `imageSize`) plus inline base64 `inlineData` parts for reference images.
- **Model Discovery**: Queries `GET /v1beta/models` using `X-Goog-Api-Key` / Bearer headers (`fetchGatewayModels` in `apps/server-go/internal/production/server.go`).
- **SSR/SSRF Guard**: Server-side requests validate the base URL via `netguard.ValidateOutboundURL` and use `NewSafeHTTPClient` with DNS pinning and redirect blocking. Errors are redacted with `redactSecret` so API keys never leak into error banners or query URLs.
