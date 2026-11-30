# Deployment Guide

English | [简体中文](./DEPLOY.zh-CN.md)

This guide covers self-hosted **Image Agent Studio** deployments across local development, single-container Go Quickstart, split Gateway Docker Compose, and standard Linux VPS + Nginx setups. For container quickstart basics, see [Docker Deployment Guide](./DOCKER.md).

Image Agent Studio provides three core building blocks:

- **Static Creation Workstation**: `studio.html` and hashed assets under `studio-assets/`.
- **Gateway / Provider Proxy**: Validates credentials server-side, syncs models, dispatches image/video generation and prompt optimization, while keeping accounts, quotas, and upstream billing isolated in your provider or gateway.
- **Pure-Go Server & Persistence (`apps/server-go`)**: Single-binary HTTP + SSE backend backed by embedded SQLite WAL (`modernc.org/sqlite`) and atomic `0700`/`0600` filesystem storage for history, active canvas sessions, generation jobs, and localized assets.

Always point `STUDIO_DATA_DIR` to durable storage (for example `/var/lib/image-agent-studio` or a named Docker volume) so browser reloads and service restarts never lose active sessions or generated assets.

---

## 1. Prerequisites

- **Go 1.26+** (when building `apps/server-go` or `apps/desktop-go` from source; `CGO_ENABLED=0` supported).
- **Node.js 22.12+** (`npm ci` for frontend Vite builds and verification scripts).
- **Docker** (optional, for containerized quickstart or gateway compose).

```bash
npm ci
cp .env.example .env.local
```

---

## 2. Local Development (1-Command Setup)

Start both the pure-Go backend (`http://127.0.0.1:8787`, automatically falling back to Node if Go is missing) and the Vite frontend (`http://127.0.0.1:5173`):

```bash
npm run dev:local
```

Open `http://127.0.0.1:5173/studio.html`. Vite proxies `/studio-api/*` to the local backend so no CORS workaround is required.

---

## 3. Production Frontend Builds

Root path (`/`):

```bash
npm run build
```

Subpath (`/studio/`):

```bash
npm run build:studio
```

Build output stays in `dist/` (ignored by Git).

---

## 4. Standard Linux VPS + Systemd + Nginx

Recommended server directories:

```text
/var/www/image-agent-studio/      # Built static frontend assets
/opt/image-agent-studio/          # Service binaries / runtime wrapper
/var/lib/image-agent-studio/      # Persistent SQLite DB, user sessions, jobs & assets
```

Automated Git sync installation:

```bash
sudo git clone https://github.com/margetrp-hub/image-agent-studio.git \
  /opt/image-agent-studio-repo

sudo AI_GATEWAY_BASE_URL=https://gateway.example.com \
  STUDIO_GATEWAY_TYPE=sub2api STUDIO_GATEWAY_AUTH=api-key \
  bash /opt/image-agent-studio-repo/deploy/install.sh
```

Upgrade later with automatic pre-upgrade backup:

```bash
cd /opt/image-agent-studio-repo
sudo bash deploy/upgrade.sh
```

Merge `deploy/nginx-image-agent-studio.conf` into your Nginx server block (replacing `studio.example.com` and static paths), verify TLS and `STUDIO_ALLOWED_ORIGINS` / `STUDIO_TRUSTED_PROXIES`, then reload:

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -fsS http://127.0.0.1:8787/studio-api/health
```

---

## 5. Docker Compose

See [Docker Deployment Guide](./DOCKER.md) for the **All-in-One Go Quickstart** (`deploy/quickstart/docker-compose.go.yml`) and **Split Gateway Compose** (`docker-compose.yml`), then verify locally:

```bash
npm run check:docker
npm run smoke:docker
```

---

## 6. Docker Gateway & Host Providers

When connecting to an OpenAI-compatible gateway running on the Linux host `127.0.0.1:8080`, configure `AI_GATEWAY_BASE_URL=http://host.docker.internal:8080`, enable `extra_hosts: ["host.docker.internal:host-gateway"]` in `docker-compose.yml`, and set `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true` in trusted private networks.

For remote gateways, set `AI_GATEWAY_BASE_URL=https://gateway.example.com`.

## 7. Generation Routes

Recommended upstream routes:

```text
Text-to-image:   POST /v1/images/generations
Reference/Mask:  POST /v1/images/edits
Prompt assist:   POST /v1/chat/completions
```

`/v1/responses` is reserved for explicit compatibility testing only.

## 8. Library Assets & Anti-Scraping

Frontend assets and static JSON cannot stay confidential in client code alone. In production:

- Avoid exposing raw private galleries or prompts on static routes.
- Serve authenticated libraries via `/studio-api/library` (`VITE_STUDIO_LIBRARY_AUTH_REQUIRED=true`).
- Apply `X-Robots-Tag: noindex, nofollow, noarchive` (included in `deploy/nginx-image-agent-studio.conf`).

## 9. Optional Gateway Contract Check

Legacy Sub2API account checks can be verified (no paid generation is invoked):

```bash
AI_GATEWAY_BASE_URL=https://gateway.example.com \
AI_GATEWAY_EMAIL=you@example.com \
AI_GATEWAY_PASSWORD='your-password' \
npm run check:gateway
```

## 10. Pre-Release Verification Checklist

```bash
npm run build
npm run check:deploy
npm run check:docker
npm run check:env
npm run check:docs
npm run check:studio-build
git diff --check
git status --short --ignored
```

With Docker daemon available, also run `npm run smoke:docker`.
