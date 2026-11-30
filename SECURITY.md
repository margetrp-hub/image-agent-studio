# Security Policy & Architecture Boundary

Image Agent Studio is a self-hosted creation workstation for AI image and video APIs. It is not a model gateway, account pool, or moderation layer.

## Supported Auth & Deployment Modes

- **`STUDIO_AUTH_MODE=local`**: Single-user local workstation / Docker quickstart / Windows Desktop Go mode. Requests bind to a local workspace token hashed on disk.
- **`STUDIO_AUTH_MODE=gateway`** *(default for split Compose)*: Delegates user identity, quota, and billing to an external Sub2API / New API gateway.
- **`STUDIO_AUTH_MODE=standalone`**: Multi-user Go + SQLite WAL deployment with PBKDF2-SHA256 password hashing (600,000 iterations), AES-256-GCM encrypted provider connection envelopes (`STUDIO_MASTER_KEY`), and optional credit/CDK ledgers.

## Built-in Security Controls (`v1.0.34+`)

1. **Full-Stack Outbound SSRF Protection (`apps/server-go/internal/netguard`)**:
   - Every server-side outbound request (`gatewayRequestMethod`, `fetchGatewayModels`, `resolveStandaloneProvider`, `handlePromptRoute`, and `sqliteauth` provider binding/verification) validates URLs via `netguard.ValidateOutboundURL` and uses `netguard.NewSafeHTTPClient`.
   - Enforces DNS IP pinning during connection establishment, disables fallback environment proxies (`Proxy: nil`), blocks HTTP redirects (`http.ErrUseLastResponse`), and rejects loopback, private RFC1918, link-local / cloud metadata (`169.254.169.254`), CGNAT (`100.64.0.0/10`), multicast, IPv4-mapped IPv6 (`::ffff:127.0.0.1`), and `.local`/`.internal` hosts unless `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true` is explicitly enabled.
2. **Credential Hygiene & Secret Redaction**:
   - Browser manual API keys live only in `sessionStorage` for the active tab and are stripped before writing to `localStorage`.
   - Server storage (`SanitizeSession`, `SanitizeRecord`, `RestoreUserBackup`) recursively removes sensitive keys (`apiKey`, `gatewayBaseUrl`, `accessToken`, `refreshToken`, `password`, `secret`, `authorization`).
   - Gateway error normalization (`readGatewayJSON` / `redactSecret`) masks `Bearer` tokens, `sk-` / `rk-` / `pk-` keys, `AIza...` keys, `x-goog-api-key` headers, and query credentials (`?key=...`, `?token=...`), truncating upstream error bodies cleanly.
3. **Filesystem, SVG & HTTP Header Hardening**:
   - Process startup sets `umask(0077)` on Unix systems; data directories enforce `0700` and atomic writes enforce `0600`.
   - Asset serving sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Content-Security-Policy: sandbox; default-src 'none'` on `.svg` assets; library asset resolution verifies extension allowlists and `filepath.EvalSymlinks` subtree containment.
   - Backup snapshots validate asset extensions and enforce a 128 MiB snapshot cap.
4. **CORS, Rate Limiting & Container Hardening**:
   - Strict CORS verification checks `STUDIO_ALLOWED_ORIGINS` and exact scheme+host origin matching (loopback CORS auto-allowance applies only in `local` mode).
   - `X-Forwarded-For` / `X-Real-IP` parsing is gated behind explicit `STUDIO_TRUSTED_PROXIES` CIDR/IP allowlists; login, registration, password reset, and credit redemption share failure limiters and `STUDIO_AUTH_LOGIN_MAX_BODY_BYTES`.
   - Official Docker targets run non-root (`nginxinc/nginx-unprivileged:1.27-alpine` on `8080`, `studio` UID 1000) with `no-new-privileges:true` and `cap_drop: [ALL]`.

## Production Deployment Checklist

- Terminate TLS (HTTPS) in front of the workstation and set `STUDIO_ALLOWED_ORIGINS` to exact production origin(s).
- Configure `STUDIO_TRUSTED_PROXIES` when running behind Nginx / Caddy / Traefik / Cloudflare so rate limits see real client IPs without allowing `X-Forwarded-For` spoofing.
- Keep `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=false` unless you deliberately connect to trusted internal LAN services.
- Keep `STUDIO_DATA_DIR` outside web static roots and back it up before upgrades.

## Supported Versions

| Version | Supported | Notes |
| :--- | :--- | :--- |
| `1.0.x` (Pure-Go Core & Web UI) | Yes | Active security patches and CI verification |
| `< 1.0` (Retired Node/Electron prototypes) | No | Upgrade to `1.0.34+` |

## Reporting a Vulnerability & SLA

Please report security vulnerabilities privately via [GitHub Security Advisories](https://github.com/margetrp-hub/image-agent-studio/security/advisories/new) instead of opening public issues. For enterprise compliance inquiries or fallback maintainer contact when advisories are inaccessible, use the maintainer contact details listed on the repository owner profile (`@margetrp-hub`). Do not include live API keys, bearer tokens, or private deployment logs in public reports.

- **Initial acknowledgment**: within **48 hours**.
- **Triage & remediation plan**: within **7 calendar days**, including severity assessment and target fix release window.
