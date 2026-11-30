# VPS Direct Git Repository Sync Deployment

**English** | [简体中文](./VPS-GIT-SYNC.zh-CN.md)

This guide explains how to replace manual `.zip` uploads with direct GitHub synchronization (`git pull`, local build, systemd restart, backup-first, and self-check) on a Linux VPS so GitHub remains the single source of truth.

For single-container pure-Go deployments, see [DOCKER.md](./DOCKER.md). For Chinese instructions, see [VPS-GIT-SYNC.zh-CN.md](./VPS-GIT-SYNC.zh-CN.md).

## Standard Paths

Recommended directories on a fresh server:

```text
/opt/image-agent-studio-repo/     # Git repository checkout
/var/www/image-agent-studio/      # Built static frontend served by Nginx
/opt/image-agent-studio/          # Service runtime directory (Go studio-server binary or Node compat service)
/var/lib/image-agent-studio/      # SQLite WAL DB, sessions, jobs & protected assets
```

This layout does not depend on Sub2API or NewAPI. It operates as an independent workstation connecting to any configured upstream via `AI_GATEWAY_BASE_URL`, `VITE_AI_*`, or browser provider presets.

## Preserving Legacy Directory Layout

Existing hosts running legacy paths (such as `/var/www/legacy-studio/`, `/opt/image-sub2api-studio/`, `/var/lib/image-sub2api-studio/`) can keep them untouched by explicitly passing `STATIC_DIR`, `SERVICE_DIR`, `DATA_DIR`, and `SERVICE_NAME` during sync so existing histories and protected libraries remain linked.

## Initial Installation

```bash
sudo apt-get update
sudo apt-get install -y git nodejs npm

sudo git clone https://github.com/margetrp-hub/image-agent-studio.git \
  /opt/image-agent-studio-repo

sudo AI_GATEWAY_BASE_URL=https://gateway.example.com \
  STUDIO_GATEWAY_TYPE=sub2api STUDIO_GATEWAY_AUTH=api-key \
  bash /opt/image-agent-studio-repo/deploy/install.sh
```

`deploy/install.sh` invokes `deploy/sync-from-git.sh` and installs the `image-agent-studio-history` systemd service (plus the Nginx snippet in `deploy/nginx-image-agent-studio.conf`).

## Standard Upgrades (Backup-First)

```bash
cd /opt/image-agent-studio-repo
sudo bash deploy/upgrade.sh
```

`deploy/upgrade.sh` snapshots `/var/lib/image-agent-studio` before pulling changes, rebuilding frontend assets, restarting systemd, and running `deploy/self-check.sh`.

Skip the automated backup only when you have an external snapshot:

```bash
cd /opt/image-agent-studio-repo
sudo BACKUP_FIRST=0 bash deploy/upgrade.sh
```

## Admin Console Manual Upgrades

Standard installs enable `image-agent-studio-manual-upgrade.path`, which does not auto-poll or silently overwrite production. When an admin triggers **Check & Upgrade** in `/admin/`, a fixed upgrade marker is written, VPS checks the latest GitHub Release, backs up data, deploys the release, writes status back to `/admin/`, and rolls back to the previous commit on failure.

```bash
sudo systemctl is-enabled image-agent-studio-manual-upgrade.path
sudo systemctl is-active image-agent-studio-manual-upgrade.path
sudo systemctl is-active image-agent-studio-manual-upgrade.service
```

## Consolidating Legacy Drop-Ins & Overrides

If the server previously had manual overrides (`10-runtime.conf`, `20-staging.conf`) or stale systemd units, archive them safely without deleting user data:

```bash
cd /opt/image-agent-studio-repo
sudo CLEAN_STALE_DROPINS=1 \
  INSTALL_SYSTEMD_UNIT=1 \
  STUDIO_HISTORY_PORT=8787 \
  PUBLIC_STUDIO_URL=https://studio.example.com/studio/ \
  bash deploy/sync-from-git.sh
```

For full verification with library requirement checks (`REQUIRE_LIBRARY=1`):

```bash
cd /opt/image-agent-studio-repo
sudo DATA_DIR=/var/lib/image-agent-studio \
  REQUIRE_LIBRARY=1 \
  bash deploy/sync-from-git.sh
```

## What `deploy/sync-from-git.sh` Does

1. Pulls the configured branch from GitHub.
2. Runs `npm ci` and builds the `/studio/` subpath bundle on the VPS.
3. Replaces `studio.html` and `studio-assets/` inside the static directory.
4. Updates the runtime service script or pure-Go `studio-server` binary.
5. Writes systemd runtime drop-ins while preserving `DATA_DIR`.
6. Restarts the backend service.
7. Verifies static asset hashes, service health, Inspiration library counts, and Nginx config.

## Library Verification

If the Inspiration Square or preset library looks empty, inspect protected assets under `DATA_DIR` (legacy hosts use `DATA_DIR=/var/lib/image-sub2api-studio`):

```bash
DATA_DIR=/var/lib/image-agent-studio

for f in "$DATA_DIR/library/cases.json" \
  "$DATA_DIR/library/inspirations.json" \
  "$DATA_DIR/library/style-library.json"; do
  [ -f "$f" ] || continue
  echo "== $f =="
  sudo node -e "const fs=require('fs'); const j=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); for (const [k,v] of Object.entries(j)) if (Array.isArray(v)) console.log(k, v.length);" "$f"
done

sudo find "$DATA_DIR/library/image-library" \
  -type f \( -iname '*.png' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.webp' \) | wc -l
```

## Library Restore Example

```bash
OLD_PUBLIC=/path/to/backup/public
DATA_DIR=/var/lib/image-agent-studio
NEW_LIBRARY="$DATA_DIR/library"

sudo install -d -o www-data -g www-data -m 750 "$NEW_LIBRARY"
sudo install -o www-data -g www-data -m 640 "$OLD_PUBLIC/cases.json" "$NEW_LIBRARY/cases.json"
sudo install -o www-data -g www-data -m 640 "$OLD_PUBLIC/inspirations.json" "$NEW_LIBRARY/inspirations.json"
sudo install -o www-data -g www-data -m 640 "$OLD_PUBLIC/style-library.json" "$NEW_LIBRARY/style-library.json"
sudo cp -a "$OLD_PUBLIC/images" "$NEW_LIBRARY/image-library"

sudo chown -R www-data:www-data "$DATA_DIR"
sudo find "$DATA_DIR" -type d -exec chmod 750 {} \;
sudo find "$DATA_DIR" -type f -exec chmod 640 {} \;
sudo systemctl restart image-agent-studio-history
```

## Post-Sync Verification

```bash
# Standard service or legacy compatibility unit:
systemctl is-active image-agent-studio-history
curl -s http://127.0.0.1:8787/studio-api/health

# Public ingress:
curl -I https://studio.example.com/studio/
curl -s https://studio.example.com/studio/ | grep 'studio-assets'
curl -I https://studio.example.com/studio-api/health
```

If JS/CSS assets return `text/html`, Nginx fallback or static path configuration is broken and will cause a blank page — fix `STATIC_DIR` and the `/studio/studio-assets/` alias first, then run [PUBLIC-ROUTE-SMOKE.md](./PUBLIC-ROUTE-SMOKE.md).

## Pure-Go Binary (`studio-server`) Systemd Example

To run the prebuilt pure-Go binary (`image-agent-studio-server-go-v<version>-linux-amd64.tar.gz` or `linux-arm64.tar.gz`) directly without Node.js:

```ini
[Unit]
Description=Image Agent Studio Pure-Go Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/opt/image-agent-studio
ExecStart=/opt/image-agent-studio/studio-server
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/image-agent-studio

[Install]
WantedBy=multi-user.target
```

## Core Principles

- GitHub is the single source of truth for application code.
- Frontend assets are built cleanly on target hosts or via verified release archives.
- Static assets may be replaced atomically, while `DATA_DIR` must never be overwritten.
- New servers use `/var/lib/image-agent-studio`; legacy upgrades pass explicit path overrides.
- Always verify final post-sync checks and public route smokes — never judge health solely by initial page load.
