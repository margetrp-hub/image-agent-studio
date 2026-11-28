# Image Agent Studio — Read-Only Agent Bridge

Image Agent Studio exposes local/self-hosted HTTP & SSE endpoints under `/studio-api/*` so external AI assistants, CLI scripts, or automation runners can inspect workspace context and observe generation queues without scraping UI DOM or reading private provider secrets.

## Authentication

All protected endpoints use the standard Studio bearer token:

```http
Authorization: Bearer <STUDIO_ACCESS_TOKEN>
```

> Secret isolation: None of the endpoints below ever return raw upstream `apiKey` secrets, credentials, or auth tokens.

---

## 1. Read-Only Workspace Context

`GET /studio-api/agent/context`

Optional query parameters:
- `sessionId` (string, max 120 chars): Target session snapshot to inspect. Defaults to the latest active session.

Response (`200 OK`):

```json
{
  "ok": true,
  "serviceVersion": "1.0.31",
  "authMode": "standalone",
  "readOnly": true,
  "user": { "id": "...", "email": "...", "name": "..." },
  "session": {
    "sessionId": "...",
    "label": "...",
    "prompt": "...",
    "aspectRatio": "3:4",
    "size": "2K",
    "quality": "high",
    "resolutionTier": "2k",
    "count": 1,
    "selectedModel": "...",
    "selectedCanvasId": "...",
    "updatedAt": "..."
  },
  "recentJobs": [
    {
      "id": "...",
      "sessionId": "...",
      "status": "completed",
      "stage": "completed",
      "mode": "image",
      "model": "...",
      "prompt": "...",
      "resultCount": 1,
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "recentHistory": [
    {
      "id": "...",
      "prompt": "...",
      "model": "...",
      "aspect": "3:4",
      "createdAt": "...",
      "assetCount": 1
    }
  ],
  "endpoints": {
    "agentContext": "/studio-api/agent/context",
    "generationJobs": "/studio-api/generation-jobs",
    "generationJobsStream": "/studio-api/generation-jobs/stream",
    "reversePrompt": "/studio-api/prompt/reverse",
    "library": "/studio-api/library"
  }
}
```

---

## 2. Live Generation Job Stream (SSE)

`GET /studio-api/generation-jobs/stream`

Optional query parameters:
- `sessionId` (string): Filter `snapshot` and live `job` events to a single workspace session.

Events emitted (`Content-Type: text/event-stream`):
- `event: snapshot` — Initial list `{ "ok": true, "jobs": [...] }` on connect (up to 40 latest jobs).
- `event: job` — Real-time job state transition payload pushed whenever a job is queued, dispatched, progressed, completed, failed, or canceled.
- `: keepalive` — Heartbeat comment emitted every 20s to maintain proxy connections.

---

## 3. Multimodal Image-to-Prompt Reverse Engineering

`POST /studio-api/prompt/reverse`

JSON body:
- `imageDataUrl` or `imageUrl` (string, required): `data:image/...;base64,...` (<= 14 MB) or `https://...`.
- `hint` (string, optional): Supplementary user instruction or emphasis.
- `language` (string, optional): `'zh'` (default) or `'en'`.
- `model` (string, optional): Multimodal chat model override.
- Provider routing fields (`apiKeySource`, `providerConnectionId`, `providerType`, `apiKey`, `gatewayBaseUrl`) following standard Studio provider config.

Response (`200 OK`):

```json
{
  "ok": true,
  "prompt": "...",
  "text": "...",
  "model": "..."
}
```

---

## 4. Library Server-Side Pagination & Filtering

`GET /studio-api/library`

Supports anonymous and authenticated reads.
- Without query parameters: returns the full case catalog (backward compatible).
- With any of `limit`, `offset`, `q`, `category`, or `source`: returns a filtered slice with `cases`, `totalCases`, `totalFiltered`, `limit`, `offset`, and `hasMore`.
