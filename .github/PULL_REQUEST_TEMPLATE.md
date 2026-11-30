## Summary

<!-- Describe what this PR changes and why. -->

## Related Issue

Closes #

## Verification Checklist

- [ ] Fast headless gate passes (`npm run check:fast` — covers Vite build, AST contracts, i18n, 40-file CSS cascade, deploy/doc/naming/repo checks & unit tests)
- [ ] Go tests, vet & `go mod verify` pass (`apps/server-go`, `apps/desktop-go` if touched)
- [ ] Docker & release config checks pass if deployment templates changed (`npm run check:docker`)
- [ ] No private domains, raw API keys, `.env*`, or `data/` files committed
- [ ] Bilingual UI strings (`zh-CN` & `en`) and documentation updated where applicable
