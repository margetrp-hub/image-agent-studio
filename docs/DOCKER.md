# Docker Deployment Guide

Image Agent Studio supports two official Docker layouts:

1. **All-in-One Go Quickstart (`deploy/quickstart/docker-compose.go.yml`)** — single non-root container (`studio-go-allinone`) running the Go backend, built UI, and embedded SQLite WAL.
2. **Split Gateway Compose (`docker-compose.yml`)** — unprivileged Nginx (`nginxinc/nginx-unprivileged:1.27-alpine`, port `8080`) + persistence service (`studio-history`, port `8787`) + optional `gradual-go` profile.

---

## 1. All-in-One Go Quickstart (Recommended for Personal / Small Teams)

```bash
docker compose -f deploy/quickstart/docker-compose.go.yml up -d
```

- Default URL: `http://localhost:8080/studio/`
- Default Auth Mode: `STUDIO_AUTH_MODE=local` (private local workstation; first visit opens the 2-step quickstart wizard).
- Persistent Storage: Docker volume `studio-go-data` mounted at `/data`.
- Security hardening baked in: non-root `studio` user, `no-new-privileges:true`, and `cap_drop: [ALL]`.

To override defaults cleanly without modifying the compose file, copy or create `deploy/quickstart/.env.quickstart`.

---

## 2. Standard Gateway Production Compose (`docker-compose.yml`)

Use this when you already manage users and quota with **Sub2API** or **New API**:

```bash
cp .env.example .env
# Edit .env: set AI_GATEWAY_BASE_URL, STUDIO_GATEWAY_TYPE, STUDIO_ALLOWED_ORIGINS
docker compose up --build -d
```

Minimal `.env`:

```env
STUDIO_PORT=8080
AI_GATEWAY_BASE_URL=https://gateway.example.com
STUDIO_GATEWAY_TYPE=sub2api
STUDIO_GATEWAY_AUTH=api-key
STUDIO_AUTH_MODE=gateway
STUDIO_ALLOWED_ORIGINS=https://studio.example.com
STUDIO_VERSION=1.0.33
```

### Reverse Proxy Subpaths & Trusted Proxies

If you place another reverse proxy (Nginx / Caddy / Traefik / Cloudflare) in front of the Go server:

- Set `STUDIO_BASE_PATH=/studio` if hosting under a subpath.
- Set `STUDIO_TRUSTED_PROXIES` (comma-separated CIDRs/IPs, e.g., `10.0.0.0/8,172.16.0.0/12`) so rate limiting reads real client IPs from `X-Forwarded-For` only when forwarded by your proxy.

---

## 3. Useful Operations & Checks

```bash
# Validate Compose syntax, hardening flags, and quickstart/lite manifests
npm run check:docker

# End-to-end container smoke (builds & tests container persistence across restarts)
npm run smoke:docker

# Health check inside container or host
curl -fsS http://127.0.0.1:8080/studio-api/health
```

Do **not** run `docker compose down -v` unless you intentionally want to wipe persisted history, sessions, and generated images.
