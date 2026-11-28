# Image Agent Studio

> **New to Image Agent Studio?** Start with the [Quickstart Guide (ZH)](docs/QUICKSTART.zh-CN.md) — choose between the **Zero-Config Pure Go Windows Desktop App**, **Single-Container Go All-in-One Docker**, or **Gateway Lite Docker**.

## 30-Second Quick Start

| Option | Best For | Command / Download |
| :--- | :--- | :--- |
| **Pure Go Windows Desktop** | Personal creators (zero Node/Docker setup) | Download `image-agent-studio-desktop-go-v*-windows-amd64.zip` from [Releases](https://github.com/margetrp-hub/image-agent-studio/releases) and launch the `.exe` |
| **Go All-in-One Container** | Single-container self-hosting (UI + Go server + SQLite WAL) | `docker compose -f deploy/quickstart/docker-compose.go.yml up -d` -> `http://localhost:8080/studio/` |
| **Gateway Lite Docker** | Existing Sub2API / New API deployments | Copy `.env.example` to `.env`, set `AI_GATEWAY_BASE_URL`, then `docker compose up --build -d` (or use `image-agent-studio-lite-<ver>.tar.gz`) |

I built Image Agent Studio because image creation work was getting split across too many places. Prompts sat in one tab, reference images in another, parameters were hidden inside request payloads, and useful results could vanish after a refresh.

This project keeps that loop in one durable workspace: write the brief, attach references, choose the model route, generate or edit, keep the result on a canvas, and continue from any image without losing the prompt, mask, branch, or history behind it.

The core project does **not** depend on Sub2API, NewAPI, or any single gateway. It connects to official OpenAI-style APIs, Google Gemini native APIs, xAI Grok, custom OpenAI-compatible endpoints, NewAPI-compatible deployments, and Sub2API-compatible deployments.

Image Agent Studio is a standalone workstation. It is not the Image Agent Canvas Codex plugin, and it does not embed that plugin.

Demo: [studio.ohlao.cfd/studio/](https://studio.ohlao.cfd/studio/) · Chinese README: [README.zh-CN.md](./README.zh-CN.md) · QQ Group: `260789529`

Each published release automatically builds a matching lite bundle: prebuilt UI plus the necessary task service, with identity and billing owned by your gateway. See [lite releases](docs/LITE-RELEASE.md) for downloads, verification and retry behavior.

## Current Runtime & Architecture (`v1.0.33+`)

As of `v1.0.33`, Image Agent Studio ships a **production-parity Go server (`apps/server-go` with pure-Go `modernc.org/sqlite` WAL)**, a **zero-Electron Edge WebView2 Go Windows desktop client (`apps/desktop-go`)**, and the Node compatibility runtime (`scripts/image-agent-studio-history-service.mjs`):

- Text-to-image uses `POST /v1/images/generations` by default; reference image and mask editing use `POST /v1/images/edits`.
- Native Gemini endpoints use `/v1beta/models/{model}:generateContent`; `xai-compatible` supports durable base64 image results and asynchronous video polling.
- Prompt helper requests use `POST /v1/chat/completions`; `/v1/responses` is an explicit compatibility path.
- Docker defaults to gateway authentication (`STUDIO_AUTH_MODE=gateway`), with no Studio registration, billing or admin console. Standalone multi-user SQLite accounts and billing remain supported when `STUDIO_AUTH_MODE=standalone` is enabled (`.env.example` section 2).
- Sessions, generation jobs, history records, and generated assets persist across refreshes and restarts; personal provider model sync blocks `localhost` and private IPs unless `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true` is explicitly configured.
- `apps/server-go` maintains PBKDF2-SHA256 user hashes, AES-256-GCM provider credential envelopes, SQLite billing/CDK ledgers, SSE job streams, and multi-protocol image/edit/video workers; `apps/desktop-go` embeds built web assets (`//go:embed all:dist`) and the Go local engine under `CGO_ENABLED=0`.

## Sharing and data durability

- New inspiration saves are private by default. Explicitly confirming publication shares the prompt, generation parameters, and media with other signed-in users; only the author can withdraw it. Existing private shares are not automatically published.
- Published media has its own copy. New remote links must be uploaded (the browser attempts conversion when readable); expired or inaccessible links can be replaced in the sharing dialog. Deleting old source history first preserves media referenced by existing private shares.
- Main prompt fields accept up to 100,000 JavaScript characters; larger values are rejected explicitly, not silently truncated. Provider-specific request limits still apply.
- Personal backups do not include global public shares, and restoring a backup does not republish them. Restore uses a journal and whole-operation rollback after errors or process interruption; this is not an fsync/power-loss guarantee.

The canonical status and ownership rules are in [docs/architecture-v1.md](./docs/architecture-v1.md) and [docs/GO-SERVER-CORE.md](./docs/GO-SERVER-CORE.md). **Image Agent Canvas** is a separate Codex plugin repository; its MCP and canvas runtime are not bundled into this workstation.

## Boundary

This repository is deliberately narrow. It is not a model provider, gateway backend, billing system, quota manager, or account-pool router.

Image Agent Studio owns:

- Creation UI.
- Projects, scenes, shots, and prompt/reference continuity.
- Provider selection and route planning.
- Infinite canvas and visual lineage.
- Session, task, history, and generated asset persistence.
- Docker, Nginx, and VPS deployment examples.

Each connected provider or gateway owns:

- Accounts and API keys.
- Model availability.
- Quota and billing.
- Upstream routing and provider-side retries.
- Provider-specific policy and moderation behavior.

See [SECURITY.md](./SECURITY.md) and [docs/PROVIDERS.md](./docs/PROVIDERS.md) for the full security and integration boundary.

## Screenshots

Screenshots use demo data with masked keys.

![Main studio workspace Chinese](docs/screenshots/workstation-zh.png)

![Main studio workspace English](docs/screenshots/workstation-en.png)

## Local Run

For the easiest self-hosted setup, copy `.env.example` to `.env`, set `AI_GATEWAY_BASE_URL` to your gateway site root, and choose `STUDIO_GATEWAY_TYPE=sub2api` or `newapi`. Then run `docker compose up --build -d` and open `http://localhost:8080/studio/`. Connect using your own inference API key. No Studio admin account or shared server API key is needed.

The default `STUDIO_GATEWAY_AUTH=api-key` stores a private workspace per verified key. Credentials stay in the browser tab session; reconnect with the same key after closing it. Export a personal backup before rotating a key, then restore it after connecting with the new key. Quota and charges remain on the gateway. For stable account-based history, `STUDIO_GATEWAY_AUTH=account` accepts a Sub2API account access token or a New API account access token plus user ID. It reads existing inference keys; it never creates one automatically. See [Docker setup](docs/DOCKER.zh-CN.md).

```bash
npm install
cp .env.example .env.local
# Configure the gateway and set STUDIO_DATA_DIR=./.image-sub2api-studio-data
# and STUDIO_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173 in .env.local.
node --env-file=.env.local scripts/image-agent-studio-history-service.mjs
# In a second terminal:
npm run dev:studio
```

For local testing against a cloud OpenAI-compatible gateway:

```env
VITE_DEV_AI_GATEWAY_PROXY_TARGET=https://your-gateway-domain
```

The local Vite server will proxy `/v1`, `/api`, and `/login` to that gateway to avoid browser CORS during development.

## Production Build

Root path:

```bash
npm run build
```

`/studio/` subpath:

```bash
STUDIO_BASE_PATH=/studio/ npm run build
```

Windows PowerShell:

```powershell
$env:STUDIO_BASE_PATH="/studio/"
npm run build
Remove-Item Env:\STUDIO_BASE_PATH
```

Upload files from `dist/`. Do not upload the source-root `studio.html` directly; production must use the built `dist/studio.html`.

## Minimum Environment

```env
VITE_AI_GATEWAY_BASE_URL=https://gateway.example.com
VITE_AI_GATEWAY_MODEL_BASE_URL=https://gateway.example.com
VITE_AI_IMAGE_ROUTE=auto
VITE_AI_RESPONSES_MODEL=gpt-5.5
VITE_AI_GATEWAY_LOGIN_URL=https://studio.example.com/login
VITE_STUDIO_HISTORY_BASE_URL=https://studio.example.com
VITE_STUDIO_BACK_URL=/
VITE_STUDIO_LIBRARY_AUTH_REQUIRED=false
VITE_DEV_AI_GATEWAY_PROXY_TARGET=https://gateway.example.com
```

Notes:

- `VITE_AI_GATEWAY_BASE_URL` is used for login, profile, and key-list APIs when the gateway exposes account APIs.
- `VITE_AI_GATEWAY_MODEL_BASE_URL` is used for `/v1/models`, image generation, image editing, and prompt helper routes.
- `VITE_AI_IMAGE_ROUTE=auto` keeps text-to-image on `/v1/images/generations` and reference/mask edits on `/v1/images/edits`.
- Set `VITE_AI_IMAGE_ROUTE=responses` only when your upstream explicitly supports image generation through `/v1/responses`.
- Set `VITE_STUDIO_LIBRARY_AUTH_REQUIRED=true` only after `/studio-api/library` is available behind authentication.

## Standard VPS Layout

New independent deployments should use the `image-agent-studio` layout:

```text
/opt/image-agent-studio-repo/     # Git checkout
/var/www/image-agent-studio/      # Built static files
/opt/image-agent-studio/          # Node history/session service
/var/lib/image-agent-studio/      # History, sessions, queues, generated assets, protected library
```

Existing VPS installs can keep legacy paths such as `/var/www/ohlaoo-studio`, `/opt/image-sub2api-studio`, and `/var/lib/image-sub2api-studio` by passing explicit environment variables to `deploy/sync-from-git.sh`. That avoids making old history, sessions, queues, generated images, or protected library assets look lost after the rename.

First install on a new server:

```bash
sudo REPO_URL=https://github.com/margetrp-hub/image-agent-studio.git \
  BRANCH=main \
  bash -c 'git clone --branch "$BRANCH" "$REPO_URL" /opt/image-agent-studio-repo && bash /opt/image-agent-studio-repo/deploy/install.sh'
```

Standard Git-sync update:

```bash
cd /opt/image-agent-studio-repo
sudo bash deploy/upgrade.sh
```

Legacy Oh Laoo VPS update, preserving current production paths:

```bash
cd /opt/image-agent-studio-repo

sudo BRANCH=main \
  REPO_DIR=/opt/image-agent-studio-repo \
  STATIC_DIR=/var/www/ohlaoo-studio \
  SERVICE_DIR=/opt/image-sub2api-studio \
  DATA_DIR=/var/lib/image-sub2api-studio \
  SERVICE_NAME=image-sub2api-studio-history \
  BASE_PATH=/studio/ \
  PUBLIC_STUDIO_URL=https://studio.ohlao.cfd/studio/ \
  REQUIRE_LIBRARY=1 \
  bash deploy/sync-from-git.sh
```

Useful guides:

- [Deployment guide](docs/DEPLOY.zh-CN.md)
- [Docker production guide](docs/DOCKER.zh-CN.md)
- [VPS Git sync guide](docs/VPS-GIT-SYNC.zh-CN.md)
- [Server update guide](deploy/UPDATE-SERVER.zh-CN.md)
- [Provider and adapter notes](docs/PROVIDERS.md)
- [Naming lines and compatibility boundaries](docs/NAMING-LINES.md)
- [Release notes](RELEASE_NOTES.md)

## Release Packages

Git sync is the preferred production update path. Zip packages remain available for temporary environments that cannot pull from GitHub:

```bash
npm run package:release
```

This creates:

- `image-agent-studio-core-update-*.zip`: static front-end files.
- `image-agent-studio-service-update-*.zip`: service files and deployment docs for `/opt/image-agent-studio`.

## Docker Deployment

Docker Compose starts two containers:

- `studio-web`: Nginx static front-end and same-origin proxy.
- `studio-history`: Node persistence service for history, sessions, jobs, and generated assets.

```bash
cp .env.example .env
docker compose up --build -d
```

Default URL:

```text
http://localhost:8080/studio/
```

Persistent data lives in the `studio-data` volume. Do not run `docker compose down -v` unless you intend to delete history, queued jobs, and generated assets.

If your OpenAI-compatible gateway runs on the host at `127.0.0.1:8080`, keep:

```env
AI_GATEWAY_UPSTREAM=http://host.docker.internal:8080
```

If the gateway is remote:

```env
AI_GATEWAY_UPSTREAM=https://your-gateway-domain
```

See [docs/DOCKER.zh-CN.md](./docs/DOCKER.zh-CN.md) for the full Docker path.

## Windows Desktop Packaging (Go Native & Electron)

Starting in `v1.0.33`, the primary desktop client is the zero-Node/zero-Electron Go Edge WebView2 application (`apps/desktop-go`). The legacy Electron wrapper remains available via `package:windows`:

```bash
npm run package:desktop:go   # pure-Go Windows desktop zip + Linux Go server tarball
npm run package:windows      # compatibility Electron + Node package
```

Built `.exe` artifacts stay out of source control and are published via GitHub Releases. See [Windows desktop notes](docs/WINDOWS-DESKTOP.zh-CN.md).

## Verification

No-paid-generation local gate:

```bash
npm run check:local
```

Focused checks for deployment work:

```bash
npm run check:deploy
npm run check:docker
npm run check:desktop
npm run check:env
npm run check:docs
npm run check:studio-build
```

When Docker is available:

```bash
npm run smoke:docker
```

Provider route guard:

```bash
npm run check:providers
```

Gateway account contract check, without paid image generation:

```bash
AI_GATEWAY_BASE_URL=https://gateway.example.com \
AI_GATEWAY_EMAIL=you@example.com \
AI_GATEWAY_PASSWORD='your-password' \
npm run check:gateway
```

## Project Structure

```text
apps/
  web/                               project-oriented workstation in integration
  server-go/                         gradual Go control and data core
  desktop/                           Electron packaging/runtime boundary
  miniapp/ and android/              client boundaries; not complete products
packages/
  contracts/                         provider-neutral JSON Schemas
  theme/                             shared semantic theme tokens
src/
  studio.jsx                         production-compatible workstation UI
  studio/                            provider, storage, error, and workflow helpers
scripts/
  image-agent-studio-history-service.mjs     Node Studio service entry
  image-sub2api-studio-history-service.mjs   legacy compatibility wrapper
deploy/
  image-agent-studio-history.service
  nginx-image-agent-studio.conf
  sync-from-git.sh
docs/
  architecture-v1.md                 canonical architecture and status
  migration-v1.md                    staged cutover and rollback plan
  adapters/                          provider-specific contracts
public/
  cases.json
  inspirations.json
  style-library.json
```

## Continuous Integration

Pull requests and pushes to `main` run `.github/workflows/ci.yml`. The checks build both web entry points, run the existing contract and browser recovery suites, test the Go server with the race detector, and build and smoke-test Docker images. Upgrade ZIPs are built and inspected on Linux, including their matching core/service contents.

These checks use local fixtures and disposable containers; they do not require provider credentials. Failed checks remain visible in the Actions logs. Rerun the failed job after fixing its cause. CI does not publish a release or deploy a VPS.

## License

Code is released under the [MIT License](LICENSE). Community prompt templates follow `CC BY 4.0` where applicable. Third-party dependencies, prompt sources, user-provided assets, and external provider services keep their own licenses or service terms.
