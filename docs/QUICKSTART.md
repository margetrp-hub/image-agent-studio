# 3-Minute Quick Start

Starting with `v1.0.34`, **Image Agent Studio** runs on a pure-Go backend with embedded SQLite WAL persistence — no external database or Node.js runtime required for end users.

### 2-Question Quick Picker

1. **Do you use Docker?** No → **Option 1 (Windows Desktop `.zip`)**. Yes → Question 2.
2. **Do you need built-in multi-user accounts & credit ledgers?** No → **Option 2 (`local` single-container)** or **Option 4 (existing Sub2API/NewAPI relay)**. Yes → add `-e STUDIO_AUTH_MODE=standalone` in Option 2 and open `/studio/admin.html`.

---

## Option 1: Windows Pure-Go Desktop App (Easiest, Zero Config)

Ideal for creators running locally without Docker or terminal setup:

1. Download `image-agent-studio-desktop-go-v<version>-windows-amd64.zip` from [GitHub Releases](https://github.com/margetrp-hub/image-agent-studio/releases).
2. Extract and double-click `Image-Agent-Studio-Desktop.exe`.
   - **Portable mode tip**: Create a `data/` folder or an empty `portable.flag` file next to the `.exe` to keep all workspace data and WebView2 state inside the portable folder.
3. In the **Create your first image** onboarding dialog:
   - Click any of the **7 quick provider presets** (`Official OpenAI`, `Google Gemini`, `xAI Grok`, `OpenRouter`, `NewAPI / Aggregator`, `Sub2API`, or `Custom OpenAI`).
   - Paste your API key (click the eye icon if you want to verify it), click **Test connection** if desired, then click **Next**.
   - Even if you accidentally paste a full endpoint such as `https://api.openai.com/v1/images/generations` or omit `https://`, the Studio automatically normalizes it for you.
   - Type a prompt or click one of the **starter prompt chips**, then click **Generate first image**.
   - Or click **Skip for now** to browse the interface and templates first.

> Shortcut: Press `Ctrl + Shift + D` anytime in the Desktop app to switch between the local embedded Go engine and a remote Studio server.

![Onboarding quickstart presets](./screenshots/onboarding-quickstart-en.png)

---

## Option 2: Single-Container Go All-in-One Docker

One lightweight container (`studio-go-allinone`) bundling the compiled frontend, Go server, and persistent SQLite volume — no Nginx configuration required:

```bash
# Option A: Pull prebuilt multi-arch image from GHCR (zero local build, hardened rootfs)
docker run -d --name image-agent-studio \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 -v studio-go-data:/data \
  ghcr.io/margetrp-hub/image-agent-studio:latest

# Option B: Build & run locally with Docker Compose (ops helpers: npm run ops:self-check:quickstart / npm run ops:upgrade:quickstart)
docker compose -f deploy/quickstart/docker-compose.go.yml up --build -d
```

For Windows PowerShell (`standalone` multi-user example without local build):

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
docker run -d --name image-agent-studio `
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  --cap-drop ALL --security-opt no-new-privileges:true `
  -p 127.0.0.1:8080:8080 -v studio-go-data:/data `
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true -e STUDIO_MASTER_KEY="$MasterKey" `
  ghcr.io/margetrp-hub/image-agent-studio:latest
```

Open in your browser:

```text
http://localhost:8080/studio/
```

To customize ports, switch auth mode (`STUDIO_AUTH_MODE=gateway` or `standalone`), or bind a non-loopback address (`STUDIO_BIND_HOST=0.0.0.0`), copy `deploy/quickstart/.env.quickstart.example` to `deploy/quickstart/.env.quickstart`, edit it, and force container recreation so environment changes take effect cleanly:

```bash
cp deploy/quickstart/.env.quickstart.example deploy/quickstart/.env.quickstart
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

---

## Option 3: Local Developer Setup (1 Command)

For contributors or users running from source:

```bash
npm ci
npm run dev:local
```

This starts the local Go server (`http://127.0.0.1:8787`, automatically falling back to Node if Go is unavailable) and Vite dev server (`http://127.0.0.1:5173`), then open `http://127.0.0.1:5173/studio.html`.

---

## Option 4: Existing Sub2API / NewAPI Gateway (Lite Docker Compose)

If you already operate a Sub2API or NewAPI relay managing user accounts and balances:

1. Copy `.env.example` to `.env` and update the Quick Start section:

   ```env
   AI_GATEWAY_BASE_URL=https://your-gateway.example
   STUDIO_GATEWAY_TYPE=sub2api   # or newapi
   # For local Docker Compose testing on :8080, allow local browser origins (use HTTPS origin in production):
   STUDIO_ALLOWED_ORIGINS=http://localhost:8080,http://127.0.0.1:8080
   ```

2. Launch with Docker Compose:

   ```bash
   docker compose up --build -d
   ```

3. Open `http://localhost:8080/studio/` and sign in with your gateway API key. To deploy without building frontend assets locally, download `image-agent-studio-lite-<version>.tar.gz` from [GitHub Releases](https://github.com/margetrp-hub/image-agent-studio/releases).

---

## Quick Provider Reference

| Preset | Example Base URL | Default Image Model |
| :--- | :--- | :--- |
| **Official OpenAI** | `https://api.openai.com/v1` | `gpt-image-2` |
| **Google Gemini** | `https://generativelanguage.googleapis.com` | `gemini-3.1-flash-image` |
| **xAI Grok** | `https://api.x.ai/v1` | `grok-imagine-image` |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `google/gemini-2.5-flash-image-preview` |
| **NewAPI / Aggregator** | `https://your-relay.example` | `gpt-image-2` |
| **Sub2API** | `https://your-gateway.example` | `gpt-image-2` |
| **Custom OpenAI-compatible** | Any HTTP(S) compatible endpoint | `gpt-image-2` |

---

## Troubleshooting (Top 3)

1. **`ORIGIN_NOT_ALLOWED` (HTTP 403)**: Add the exact `scheme://host:port` from your browser's address bar into `STUDIO_ALLOWED_ORIGINS` (comma-separated) and restart.
2. **Model list is empty after sync**: Some relays do not expose `/v1/models`; type the model ID directly into the **Image model** field and generate as normal.
3. **Connecting to localhost / LAN providers (e.g., Ollama, ComfyUI) from Docker or Go server**: Outbound private/loopback IPs are blocked by default for SSRF protection. Set `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS=true` only in trusted private networks.
