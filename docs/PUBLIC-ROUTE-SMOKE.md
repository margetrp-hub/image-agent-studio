# Public Route Smoke Verification

**English** | [简体中文](./PUBLIC-ROUTE-SMOKE.zh-CN.md)

After syncing or upgrading a live VPS deployment (see [VPS-GIT-SYNC.md](./VPS-GIT-SYNC.md)), verify not only that the page loads, but also that the latest frontend asset hashes are active and that clicking Generate routes cleanly through `/studio-api/generation-jobs` instead of hitting `/v1/responses`.

## Command

Run from the repository root:

```bash
npm run smoke:public:route -- https://studio.example.com/studio/

# Optional: assert exact expected JS/CSS bundle filenames built on the server
PUBLIC_STUDIO_URL=https://studio.example.com/studio/ \
EXPECTED_STUDIO_JS=studio-xxxx.js \
EXPECTED_STUDIO_CSS=studio-yyyy.css \
  npm run smoke:public:route
```

The smoke script opens the public studio URL in Playwright, injects a mock manual gateway configuration, intercepts API calls to return a 1px synthetic PNG without spending real upstream quota, and prints a JSON diagnostic summary.

## Expected Output

```json
{
  "ok": true,
  "pageUrl": "https://studio.example.com/studio/",
  "jsAssets": ["studio-xxxx.js"],
  "cssAssets": ["studio-yyyy.css"],
  "resultImages": ["data:image/png;base64,..."],
  "requests": {
    "generations": [],
    "responses": [],
    "chat": [],
    "jobs": [
      {
        "method": "POST",
        "body": {
          "request": {
            "route": "generations"
          }
        }
      }
    ]
  }
}
```

Meaning:

- The browser submits generation jobs exclusively to `/studio-api/generation-jobs`.
- Server dispatch route resolves cleanly to `generations`.
- The Generate button never directly invokes `/v1/responses` or prompt helper `/v1/chat/completions`.

## Troubleshooting Failures

If `responses` is non-empty, stale bundle code or misrouted adapters are still active.

If `jsAssets` / `cssAssets` still point to old hashes, verify which assets the VPS is actually serving:

```bash
cd /opt/image-agent-studio-repo
git rev-parse --short HEAD
curl -s https://studio.example.com/studio/ | grep 'studio-assets'
```

If hashes remain stale, confirm Nginx reads the matching `STATIC_DIR` (default `/var/www/image-agent-studio`) and that `deploy/sync-from-git.sh` completed without error.
