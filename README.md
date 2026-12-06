# Image Agent Studio

[![CI](https://github.com/margetrp-hub/image-agent-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/margetrp-hub/image-agent-studio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go 1.26](https://img.shields.io/badge/Go-1.26-00ADD8.svg)](./apps/server-go/go.mod)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933.svg)](./package.json)
[![Release](https://img.shields.io/github/v/release/margetrp-hub/image-agent-studio)](https://github.com/margetrp-hub/image-agent-studio/releases)

**[English](./README.md)** · **[简体中文](./README.zh-CN.md)** · **[Live Demo](https://studio.yhoo.lol/studio/)** · **[Quick Start](./docs/QUICKSTART.md)** · **[Documentation Index](./docs/README.md)**

Self-hosted AI image & video creation workstation — unifying prompt writing, reference-guided generation, Mask inpainting, infinite visual canvas branching, task queues, and durable local asset storage in one workspace, powered by a **pure-Go server (`apps/server-go` + SQLite WAL)** and **zero-Electron Edge WebView2 desktop app (`apps/desktop-go`)**.

> **Native Multi-Provider Support**: Built-in adapters and one-click presets for **xAI Grok** (`https://api.x.ai/v1`, `grok-imagine-image`, async `xai-compatible` video polling), **OpenAI** (`gpt-image-2`, `/v1/images/edits`, `/v1/responses`), **Google Gemini** (native `/v1beta` image dispatch), **OpenRouter**, **NewAPI**, and **Sub2API**.

![Image Agent Studio Workspace (EN)](docs/screenshots/workstation-en.png)

<details>
<summary>More previews: Light theme, Inspiration Gallery &amp; 390px Mobile Canvas (click to expand)</summary>

<p align="center">
  <img src="docs/screenshots/workstation-light-en.png" alt="Image Agent Studio Light Theme Workspace (EN)" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/gallery-en.png" alt="Inspiration Gallery &amp; Curated Prompt Presets (EN)" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/mobile-en.png" alt="390px Mobile Canvas Workflow (Light EN)" width="390" />
</p>

</details>

<p align="center">
  <img src="docs/screenshots/canvas-workflow-en.png" alt="Infinite Canvas Lineage & Branching Workflow (EN)" width="100%" />
</p>

---

## 60-Second Quick Start

**2-Question Picker** — find your fastest path in 5 seconds:

1. **Do you use Docker?**
   - **No (Windows local)** → Download the **Windows Pure-Go Desktop** `.zip` (Option 1 below, zero setup).
   - **No (macOS / Linux local)** → Start directly from source with **Option 3** (`npm ci && npm run dev:local`).
   - **Yes** → Go to Question 2.
2. **Do you need built-in multi-user accounts & credits?**
   - **No (Solo / existing Sub2API or NewAPI relay — open-source self-hosted AI API aggregation & quota gateways)** → Run **Single-Container Go Docker (`local`)** (Option 2) or **Gateway Compose** (Option 4).
   - **Yes (Team accounts, encrypted upstream keys & credits)** → Run **Standalone Multi-User Quickstart** below and initialize the first admin at `/studio/admin.html`.

| Option | Best For | Command / Download | Guide |
| :--- | :--- | :--- | :--- |
| **1. Windows Pure-Go Desktop** | Creators & personal local use (zero Docker/Node setup) | Download `image-agent-studio-desktop-go-v*-windows-amd64.zip` from [Releases](https://github.com/margetrp-hub/image-agent-studio/releases) and launch the `.exe` | [Windows Desktop](./docs/WINDOWS-DESKTOP.md) |
| **2. Single-Container Go Docker** | Instant self-hosting (UI + Go server + SQLite WAL) | `docker run -d --name image-agent-studio --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges:true -p 127.0.0.1:8080:8080 -v studio-go-data:/data ghcr.io/margetrp-hub/image-agent-studio:latest` → `http://localhost:8080/studio/` | [Docker Guide](./docs/DOCKER.md) |
| **3. Local Dev from Source** | Contributors, macOS/Linux local use & customization | `npm ci && npm run dev:local` → `http://127.0.0.1:5173/studio.html` | [Contributing](./CONTRIBUTING.md) |
| **4. Gateway Production Compose** | Existing **Sub2API / NewAPI** API-relay teams | `cp .env.example .env` (set `AI_GATEWAY_BASE_URL` & `STUDIO_ALLOWED_ORIGINS`), `docker compose up --build -d` → `http://localhost:8080/studio/` | [Providers & Adapters](./docs/PROVIDERS.md) |

<details>
<summary>Prebuilt GHCR Standalone Multi-User Quick Start (Zero Build · Bash &amp; PowerShell)</summary>

> Container note: Uses an isolated container name (`image-agent-studio-standalone`) and volume (`studio-standalone-data`) so it will not collide with Option 2. If `:8080` is already used by `image-agent-studio`, run `docker stop image-agent-studio` first or map another host port (`-p 127.0.0.1:8081:8080 -e STUDIO_ALLOWED_ORIGINS=http://localhost:8081,http://127.0.0.1:8081`). Retain `--read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges:true`.

**Linux / macOS / Git Bash (`bash`)**:

```bash
docker run -d --name image-agent-studio-standalone \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data \
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true \
  -e STUDIO_MASTER_KEY="$(openssl rand -hex 32)" \
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

**Windows (`PowerShell`)**:

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
docker run -d --name image-agent-studio-standalone `
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  --cap-drop ALL --security-opt no-new-privileges:true `
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data `
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true `
  -e STUDIO_MASTER_KEY="$MasterKey" `
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

Then open `http://localhost:8080/studio/admin.html` to complete first-time administrator setup directly in the UI (on public hosts set `STUDIO_BOOTSTRAP_TOKEN`, or run the container CLI — **Bash**: `printf '%s\n' 'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin` / **PowerShell**: `'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin`). When managing Compose via `deploy/quickstart/docker-compose.go.yml`, use `npm run ops:self-check:quickstart` & `npm run ops:upgrade:quickstart`.

</details>

### Runtime Modes (`local` / `gateway` / `standalone`)

| Mode (`STUDIO_AUTH_MODE`) | Best For | Identity & Key Ownership | Persistence |
| :--- | :--- | :--- | :--- |
| **`local`** (Desktop / Quickstart) | Solo creators & private self-hosting | Loopback zero-config workspace (persists `.local-workspace-token` for non-loopback origins; explicit `STUDIO_LOCAL_WORKSPACE_TOKEN` optional) | Local `data/` & SQLite WAL |
| **`gateway`** (Default Compose) | Existing Sub2API / NewAPI sites | Managed by upstream gateway; personal API key stays in `sessionStorage` | Gateway token + Studio workspace store |
| **`standalone`** (Multi-User Site) | Teams & hosted credit workspaces | PBKDF2-SHA256 user accounts, AES-256-GCM supplier secrets & credits/CDK ledger | Pure-Go SQLite WAL (`auth.sqlite`) |

**Standalone Multi-User Compose Quick Start** (idempotent setup, single Go container with accounts & credits; see [Docker Guide](./docs/DOCKER.md) for Windows PowerShell steps):

```bash
cp deploy/quickstart/.env.quickstart.example deploy/quickstart/.env.quickstart && sed -i.bak '/^STUDIO_AUTH_MODE=/d;/^STUDIO_CREDITS_ENABLED=/d;/^STUDIO_MASTER_KEY=/d' deploy/quickstart/.env.quickstart && rm -f deploy/quickstart/.env.quickstart.bak
printf "STUDIO_AUTH_MODE=standalone\nSTUDIO_CREDITS_ENABLED=true\nSTUDIO_MASTER_KEY=%s\n" "$(openssl rand -hex 32)" >> deploy/quickstart/.env.quickstart
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

After startup, open `http://localhost:8080/studio/admin.html` to create the initial administrator account (or run `npm run auth:create-admin` when developing from source; default request cap is **120 MiB**, per-image limit is **32 MiB**, and Inspiration raw video share limit is **88 MiB**).

---

## First-Run Experience & Supported Providers

Open the studio and finish setup in under a minute using the built-in onboarding dialog:

- **7 One-Click Presets**: **Official OpenAI**, **Google Gemini**, **xAI Grok**, **OpenRouter**, **NewAPI / Aggregator**, **Sub2API**, and **Custom OpenAI** — automatically populating endpoint defaults and starter models.
- **Smart URL Normalization**: Accidentally pasting a full path like `https://api.openai.com/v1/images/generations` or omitting `https://` is normalized automatically.
- **Instant Connection Test & Key Reveal**: Verify connectivity, latency, and discovered model count before saving; inspect your pasted key with a toggle or click **Skip for now** to explore first.
- **Session-Only Secret Safety**: Manually entered provider API keys stay in `sessionStorage` for the current browser tab only and are stripped recursively from `localStorage`, session snapshots, records, and backups.

### xAI Grok Native Integration

- **One-Click Onboarding Preset**: [`src/studio/providers/presets.js`](./src/studio/providers/presets.js) provides the `xai` preset (`https://api.x.ai/v1`, `grok-imagine-image` for image generation & editing).
- **Pure-Go Image & Async Video Executor**: [`apps/server-go/internal/executor/executor.go`](./apps/server-go/internal/executor/executor.go) and [`apps/server-go/internal/executor/video.go`](./apps/server-go/internal/executor/video.go) implement `AdapterXAIImages` and `AdapterXAIVideos` with asynchronous polling, `X-Client-Request-ID` forwarding, and bounded retries for transient upstream responses.
- **Contract & Unit Verification**: Verified by `npm run check:xai` ([`scripts/check-xai-provider-contract.mjs`](./scripts/check-xai-provider-contract.mjs)) and [`apps/server-go/internal/executor/video_test.go`](./apps/server-go/internal/executor/video_test.go).

![Onboarding quickstart dialog](docs/screenshots/onboarding-quickstart-en.png)

---

## Key Capabilities & Runtime Architecture (`v1.0.34+`)

- **Protocol-Aware Multi-Model Routing**:
  - Text-to-image (`POST /v1/images/generations`), Reference & Mask inpainting (`POST /v1/images/edits`), Video generation & async polling (`xai-compatible` / `video-compatible`), Prompt optimization & multimodal reverse prompt inference (`POST /v1/chat/completions`), plus explicit `/v1/responses` compatibility.
  - Native **Google Gemini** image dispatch (`/v1beta/models/{model}:generateContent`).
- **Pure-Go Production Core (`apps/server-go`)**:
  - Single-binary `CGO_ENABLED=0` Go HTTP + SSE server backed by pure-Go `modernc.org/sqlite` (WAL mode), supporting `local`, `gateway`, and multi-user `standalone` (PBKDF2-SHA256 + AES-256-GCM credentials + SQLite credits/CDK ledger) modes.
  - Full-stack SSRF protection (`netguard` IPv4/IPv6 + IPv4-mapped IPv6 + CGNAT/metadata blocking, DNS pinning, redirect refusal, proxy disabled), `TrustedProxies`-gated client IP rate limiting, recursive secret redaction, symlink-safe library serving with SVG CSP sandbox, and `0700`/`0600` atomic file writes.
- **Pure-Go Windows Desktop (`apps/desktop-go`)**:
  - Embeds the compiled workstation UI (`//go:embed all:dist`) inside an Edge WebView2 window (`go-webview2`), supports portable mode (`portable.flag` or adjacent `data/`), loopback port probing (`18787..18799`), and `Ctrl + Shift + D` hot-switching between local engine and remote servers.
- **Creative Workspace & Read-Only Agent Bridge**:
  - Single-image and infinite canvas workflows with parent/child lineage graphs, A/B slider `CompareOverlay`, `Ctrl/Cmd + K` Command Palette, PNG `tEXt` metadata embedding & extraction, client-side ZIP batch export, full **English / 简体中文** bilingual localization, and the secret-free **Read-Only Agent Bridge** (`GET /studio-api/agent/context` & `/studio-api/generation-jobs/stream` SSE — see [Agent Bridge Guide](./docs/AGENT-BRIDGE.md)).

---

## Project Boundaries

Image Agent Studio focuses strictly on the **creation workstation** layer. It is **not** a model host, billing gateway, or account-pool router.

| Studio Owns | Connected Provider / Gateway Owns |
| :--- | :--- |
| Creation UI, infinite canvas & visual lineage | Model inference & availability |
| Projects, prompt/reference/mask continuity | Accounts, API keys & quota billing |
| Protocol adapter routing & SSE job tracking | Upstream routing, retries & content moderation |
| Local/server session, history & asset durability | Upstream SLA & pricing policies |

Note: **Image Agent Canvas** is a separate Codex plugin repository and is not bundled into this workstation.

---

## Deployment & Release Options

- **Deployment Guides**: Self-host via [Docker Quickstart & Compose](./docs/DOCKER.md) (including prebuilt multi-arch `ghcr.io/margetrp-hub/image-agent-studio:latest` for `linux/amd64` + `linux/arm64`), [Full Deployment Guide](./docs/DEPLOY.md), or [VPS Git Sync](./docs/VPS-GIT-SYNC.md) (standard sync paths: `/opt/image-agent-studio-repo`, `/var/www/image-agent-studio`, `/opt/image-agent-studio`, `/var/lib/image-agent-studio`; or copy only the extracted `deploy/lite/` archive to run gateway deployments standalone — see [Deploy Presets](./deploy/README.md) and [Operations Guide](./docs/OPERATIONS.md)).
- **Release Archives**:
  - `npm run package:desktop:go` builds Windows Desktop Go zip + Linux `amd64`/`arm64` Server Go tarballs + `.sha256` checksums (verified via `--headless-check`).
  - `npm run package:release` builds `image-agent-studio-core-update-*.zip` (static frontend) and `image-agent-studio-service-update-*.zip` for offline upgrades.
  - `npm run package:lite` builds `image-agent-studio-lite-*.tar.gz` for gateway deployments without admin UI (see [Lite Release Guide](./docs/LITE-RELEASE.md)).

---

## Roadmap

- **Multi-User Go Native Worker Parity**: Complete native Go background generation scheduler & webhook parity alongside existing compatibility adapters.
- **macOS & Linux Native Desktop Targets**: Extend `apps/desktop-go` WebView packaging beyond Windows while keeping single-binary SQLite WAL portability.
- **Extensible Preset & Workflow Sharing**: Export/import portable storyboard & prompt chains across workspaces.

---

## Documentation, Verification & Community

Browse all guides in the **[Documentation Index](./docs/README.md)**, or run local verification:

```bash
# Print quick command cheat sheet
npm run help

# Run fast headless verification (static checks, build, AST, i18n, CSS, contracts, unit tests)
npm run check:fast

# Run Go server & desktop tests (Bash / Zsh)
cd apps/server-go && go test -count=1 ./... && go vet ./... && cd ../desktop-go && go test -count=1 ./... && go vet ./... && cd ../..
# PowerShell (Windows):
# Push-Location apps/server-go; go test -count=1 ./...; go vet ./...; Pop-Location; npm run check:desktop:go

# Run full pre-release Playwright browser & persistence suite
npm run check:local
```

Contributions, bug reports, and provider adapter suggestions are welcome!

- Share ideas, showcase creations, or ask questions in **[GitHub Discussions](https://github.com/margetrp-hub/image-agent-studio/discussions)**.
- Read [CONTRIBUTING.md](./CONTRIBUTING.md) ([简体中文](./CONTRIBUTING.zh-CN.md)), our [3-Step Provider Adapter Guide](./docs/adapters/README.md#how-to-add-a-new-provider-adapter-3-step-developer-guide), [CSS Architecture](./docs/CSS-ARCHITECTURE.md), and [Code of Conduct](./CODE_OF_CONDUCT.md).
- Report security issues privately via [GitHub Security Advisories](./SECURITY.md).
- Licensed under the [MIT License](./LICENSE).
