# Docker Deployment Guide

English | [简体中文](./DOCKER.zh-CN.md)

Image Agent Studio supports two official Docker layouts:

1. **All-in-One Go Quickstart (`deploy/quickstart/docker-compose.go.yml`)** — single non-root container (`studio-go-allinone`) running the Go backend, built UI, and embedded SQLite WAL.
2. **Split Gateway Compose (`docker-compose.yml`)** — unprivileged Nginx (`nginxinc/nginx-unprivileged:1.27-alpine`, port `8080`) + persistence service (`studio-history`, port `8787`) + optional `gradual-go` profile.

---

## 1. All-in-One Go Quickstart (Recommended for Personal / Small Teams)

```bash
# Compose quickstart (from repo)
docker compose -f deploy/quickstart/docker-compose.go.yml up --build -d

# Or zero-build GHCR run (hardened container, local loopback)
docker run -d --name image-agent-studio \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 -v studio-go-data:/data \
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

**Windows PowerShell** (GHCR `standalone` multi-user example using isolated container/volume names; stop `image-agent-studio` first if `:8080` is occupied):

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
docker run -d --name image-agent-studio-standalone `
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  --cap-drop ALL --security-opt no-new-privileges:true `
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data `
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true -e STUDIO_MASTER_KEY="$MasterKey" `
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

- Default URL: `http://localhost:8080/studio/` (`http://localhost:8080/studio/admin.html` for first-time `standalone` admin creation; CLI creation — **Bash**: `printf '%s\n' 'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin`, **PowerShell**: `'YourStrongPassword' | docker exec -i image-agent-studio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin`).
- Default Auth Mode: `STUDIO_AUTH_MODE=local` (zero-config on loopback containers; persists `/data/.local-workspace-token` automatically when `STUDIO_ALLOWED_ORIGINS` contains non-loopback origins — inspect via `docker exec image-agent-studio cat /data/.local-workspace-token`; **security note**: when exposing to public networks or untrusted LANs, place it behind a reverse proxy with a non-loopback `Host` header + `STUDIO_ALLOWED_ORIGINS` or set explicit `STUDIO_LOCAL_WORKSPACE_TOKEN` / `STUDIO_BOOTSTRAP_TOKEN`).
- Upload limits: **120 MiB** max request body (`STUDIO_MAX_BODY_BYTES=125829120`), **32 MiB** max single image (`STUDIO_MAX_IMAGE_BYTES=33554432`), and **88 MiB** raw video file for Inspiration sharing (accounting for Base64 JSON encoding overhead).
- Persistent Storage: Docker volume `studio-go-data` (`local`) or `studio-standalone-data` (`standalone`) mounted at `/data`.
- **Security hardening baked in**: non-root `studio` user, `read_only: true` root filesystem with `/tmp` `tmpfs`, `no-new-privileges:true`, `cap_drop: [ALL]`, memory/PID limits, `127.0.0.1` loopback binding by default (`STUDIO_BIND_HOST`), and native `/usr/local/bin/studio-server -healthcheck` without requiring `wget`.

To override defaults cleanly without modifying the compose file, copy `deploy/quickstart/.env.quickstart.example` to `deploy/quickstart/.env.quickstart` and recreate the container (`--env-file` is required whenever host `STUDIO_PORT` or `STUDIO_BIND_HOST` is changed):

```bash
cp deploy/quickstart/.env.quickstart.example deploy/quickstart/.env.quickstart
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

Or on Windows PowerShell (`5.1 / 7+`):

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
$envFile = Join-Path $PWD 'deploy/quickstart/.env.quickstart'; $srcFile = if (Test-Path $envFile) { $envFile } else { Join-Path $PWD 'deploy/quickstart/.env.quickstart.example' }
$lines = @(Get-Content -Encoding UTF8 $srcFile | Where-Object { $_ -notmatch '^STUDIO_(AUTH_MODE|CREDITS_ENABLED|MASTER_KEY)=' }) + @('STUDIO_AUTH_MODE=standalone','STUDIO_CREDITS_ENABLED=true',"STUDIO_MASTER_KEY=$MasterKey")
[IO.File]::WriteAllLines($envFile, $lines, [Text.UTF8Encoding]::new($false))
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

---

## 2. Standard Gateway Production Compose (`docker-compose.yml`)

Use this when you already manage users and quota with **Sub2API** or **New API**:

```bash
cp .env.example .env
# Edit .env: set AI_GATEWAY_BASE_URL, STUDIO_GATEWAY_TYPE, STUDIO_ALLOWED_ORIGINS
docker compose --env-file .env.example config
npm run check:docker
docker compose up --build -d
```

Minimal `.env`:

```env
STUDIO_BIND_HOST=127.0.0.1
STUDIO_PORT=8080
AI_GATEWAY_BASE_URL=https://gateway.example.com
STUDIO_GATEWAY_TYPE=sub2api
STUDIO_GATEWAY_AUTH=api-key
STUDIO_AUTH_MODE=gateway
STUDIO_ALLOWED_ORIGINS=https://studio.example.com
STUDIO_VERSION=1.0.34
```

### Reverse Proxy Subpaths & Trusted Proxies

If you place another reverse proxy (Nginx / Caddy / Traefik / Cloudflare) in front of the Go server:

- **Prebuilt `/studio/` prefix on `studio-go-allinone`**: The prebuilt frontend assets inside `studio-go-allinone` (GHCR image and `deploy/quickstart/docker-compose.go.yml`) are built with the `/studio/` base prefix. Keep `/studio/` forwarding intact on your upstream reverse proxy, or add a root redirect `302 -> /studio/` alongside passing `/studio/` and `/studio-api/` through.
- Set `STUDIO_BASE_PATH=/studio` if customizing Go server subpath routing (note: the prebuilt frontend assets bake `/studio/` in at build time, so non-`/studio` subpaths require rebuilding with `--build-arg STUDIO_BASE_PATH=/your-path/`).
- Set `STUDIO_TRUSTED_PROXIES` (comma-separated CIDRs/IPs, e.g., `10.0.0.0/8,172.16.0.0/12`) so Go server (`apps/server-go`) rate limiting and protocol detection trust forwarded headers only from your proxy (consumed by the Go server runtime).
- Both `studio-web` (Nginx CSP + `read_only: true` + `tmpfs`) and `studio-history` / `studio-server-go` bind `127.0.0.1` by default; adjust `STUDIO_BIND_HOST` only when exposing ports intentionally.

---

## 3. Useful Operations & Checks

```bash
# Validate Compose syntax, read-only hardening flags, CSP, and quickstart/lite manifests
npm run check:docker

# End-to-end container smoke (builds & tests container persistence across restarts)
npm run smoke:docker

# Production self-check and backup-first upgrade helper (append :quickstart when targeting deploy/quickstart)
npm run ops:self-check
npm run ops:upgrade
npm run ops:self-check:quickstart
npm run ops:upgrade:quickstart

# Explicit flags when running air-gapped or pre-backed-up upgrades
STUDIO_SKIP_BACKUP=true STUDIO_SKIP_PULL=true npm run ops:upgrade

# Health check inside container or host
curl -fsS http://127.0.0.1:8080/studio-api/health
```

Do **not** run `docker compose down -v` unless you intentionally want to wipe persisted history, sessions, and generated images.
