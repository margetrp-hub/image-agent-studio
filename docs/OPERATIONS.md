# Operations & Maintenance Guide

English | [简体中文](./OPERATIONS.zh-CN.md)

This guide covers administrator configuration, platform provider & credit billing operations, backup/restore workflows, upgrade verification, and unified error classification in **Image Agent Studio**. Admin operations are available at `/studio/admin.html` when running in `STUDIO_AUTH_MODE=standalone`.

---

## 1. Configuration Ownership: Admin UI vs Environment Variables

| Scope | Adjustable in Admin UI | Controlled by Server Environment |
| :--- | :--- | :--- |
| **Registration** | Open registration toggle, signup bonus credits | `STUDIO_AUTH_REGISTRATION_MODE` (`disabled` hard-blocks registration) |
| **Auth & Security** | Disable accounts, one-time password reset codes | PBKDF2 iterations (`600000`), session TTL, `TrustedProxies`-gated login rate limits |
| **Platform Providers** | Add/edit endpoints, sync & publish models, set integer credit prices | `STUDIO_MASTER_KEY` (AES-256-GCM encryption), `STUDIO_ALLOW_PRIVATE_PROVIDER_URLS` |
| **External Account Binding** | Allow users to bind personal accounts | Requires `STUDIO_MASTER_KEY`; secrets stay encrypted per-user |
| **Generation Tasks** | Publish platform models and per-output pricing | Concurrency limits, timeouts, video poll intervals & retry limits |
| **Storage & Origins** | Not mutable from runtime UI | `STUDIO_DATA_DIR`, `STUDIO_AUTH_DB_PATH`, `STUDIO_ALLOWED_ORIGINS`, `STUDIO_TRUSTED_PROXIES` |

> Never expose raw secrets or server file paths in Admin UI status screens. Always back up `STUDIO_MASTER_KEY` alongside `auth.sqlite`; database backups without the matching master key cannot decrypt stored provider credentials.

---

## 2. Platform Providers & Credit Billing

1. Configure `STUDIO_MASTER_KEY` (64 hex chars or 32-byte base64) and confirm encryption status in Admin → System.
2. Add a platform provider under **Providers & Pricing**, select its matching protocol family, and sync models (`GET /v1/models`).
3. Assign integer credit prices per image, edit, or video output (`0` enables explicit free usage) and publish verified models.
4. Enable credits in **Credits & Recharge** and optionally generate CDK redemption codes (`STUDIO_CREDIT_CODE_PREFIX`, stored as SHA-256 hashes on disk).

Billing guarantees:
- All charges are calculated server-side against stored task fee snapshots.
- Duplicate requests are deduplicated; definite generation failures automatically refund reserved credits; partial batches keep charges only for delivered outputs.
- Interrupted jobs detected after a server restart are transitioned safely to `unknown` (`INTERRUPTED_BY_RESTART`), and un-dispatched `queued` jobs have their reserved credits refunded automatically on startup (`RecoverInterruptedJobs`).

---

## 3. Backup, Restore & Upgrades

### Backup User Workspace Snapshot

```bash
export STUDIO_HISTORY_BASE_URL=https://studio.example.com
export STUDIO_BACKUP_TOKEN='<user-or-admin-session-token>'
export STUDIO_BACKUP_DIR=./backups

npm run ops:backup
```

Exports `records.json`, `session.json`, `jobs.json`, and local assets into `image-agent-studio-backup-*.json`.

### Restore Snapshot (with Automatic `pre-restore` Safety Snapshot)

```bash
export STUDIO_HISTORY_BASE_URL=https://studio.example.com
export STUDIO_BACKUP_TOKEN='<user-or-admin-session-token>'

npm run ops:restore -- ./backups/image-agent-studio-backup-xxxx.json
```

### Standard Upgrade Workflow

```bash
git pull
export STUDIO_PUBLIC_BASE_URL=https://studio.example.com
export STUDIO_HISTORY_BASE_URL=https://studio.example.com
export STUDIO_BACKUP_TOKEN='<user-or-admin-session-token>'
npm run ops:upgrade
```

`ops:upgrade` backs up current data, pulls/builds containers, restarts services, and verifies `/studio/` + `/studio-api/health` (`npm run ops:self-check`). For pure-Go standalone binary deployments, verify the binary version via `studio-server -version` and copy both `STUDIO_DATA_DIR/auth.sqlite` (and `-wal`/`-shm` when quiescent) and `STUDIO_MASTER_KEY` securely off-host.

---

## 4. Unified Error Catalog

Upstream gateway errors are normalized in `src/studio/errors/catalog.js` so users never see raw upstream HTML pages or leaked bearer tokens. Run `npm run check:errors` after modifying error mappings.
