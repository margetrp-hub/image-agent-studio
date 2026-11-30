# VPS Direct Git Repository Sync Deployment

**English** | [简体中文](./VPS-GIT-SYNC.zh-CN.md)

This guide explains how to deploy and upgrade **Image Agent Studio** on a Linux VPS directly from GitHub (`git pull`, build, systemd restart, backup-first, and health verification), avoiding manual zip uploads.

For single-container pure-Go deployments, see [DOCKER.md](./DOCKER.md). For the Chinese edition, see [VPS-GIT-SYNC.zh-CN.md](./VPS-GIT-SYNC.zh-CN.md).

## Standard Paths

Recommended directories on a fresh server:

```text
/opt/image-agent-studio-repo/     # Git repository checkout
/var/www/image-agent-studio/      # Built static frontend served by Nginx
/opt/image-agent-studio/          # Service runtime directory
/var/lib/image-agent-studio/      # SQLite WAL DB, sessions, jobs & protected assets
```

Legacy custom paths can be preserved during sync by explicitly passing `STATIC_DIR`, `SERVICE_DIR`, `DATA_DIR`, and `SERVICE_NAME`.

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

This invokes `deploy/sync-from-git.sh` and installs the `image-agent-studio-history` systemd service (`nginx` snippet in `deploy/nginx-image-agent-studio.conf`).

## Standard Upgrades (Backup-First)

```bash
cd /opt/image-agent-studio-repo
sudo bash deploy/upgrade.sh
```

`deploy/upgrade.sh` snapshots `/var/lib/image-agent-studio` before pulling changes, rebuilding frontend assets, restarting systemd, and running `deploy/self-check.sh`.

Skip automated backup only when you have an external snapshot:

```bash
cd /opt/image-agent-studio-repo
sudo BACKUP_FIRST=0 bash deploy/upgrade.sh
```

## Pure-Go Binary (`studio-server`) Systemd Example

To run the prebuilt pure-Go binary (`image-agent-studio-server-go-v<version>-linux-amd64.tar.gz`) directly without Node.js:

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

## Consolidating Legacy Drop-Ins

If the server previously had manual overrides (`10-runtime.conf`, `20-staging.conf`) or retired unit names, archive them safely without deleting user data:

```bash
cd /opt/image-agent-studio-repo
sudo CLEAN_STALE_DROPINS=1 \
  INSTALL_SYSTEMD_UNIT=1 \
  STUDIO_HISTORY_PORT=8787 \
  PUBLIC_STUDIO_URL=https://studio.example.com/studio/ \
  bash deploy/sync-from-git.sh
```
