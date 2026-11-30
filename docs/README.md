# Documentation Index / 文档索引

Welcome to **Image Agent Studio** (`v1.0.34+`). Pick your path below:

## Getting Started / 快速开始

| Topic | English | 中文 |
| :--- | :--- | :--- |
| **3-Minute Quick Start** | [QUICKSTART.md](./QUICKSTART.md) | [QUICKSTART.zh-CN.md](./QUICKSTART.zh-CN.md) |
| **Docker Self-Hosting** | [DOCKER.md](./DOCKER.md) | [DOCKER.zh-CN.md](./DOCKER.zh-CN.md) |
| **Windows Pure-Go Desktop** | [WINDOWS-DESKTOP.md](./WINDOWS-DESKTOP.md) | [WINDOWS-DESKTOP.zh-CN.md](./WINDOWS-DESKTOP.zh-CN.md) |
| **Deployment & VPS Systemd** | [DEPLOY.md](./DEPLOY.md) / [VPS-GIT-SYNC.md](./VPS-GIT-SYNC.md) | [DEPLOY.zh-CN.md](./DEPLOY.zh-CN.md) / [VPS-GIT-SYNC.zh-CN.md](./VPS-GIT-SYNC.zh-CN.md) |

## Architecture & Core / 架构与核心

- [Architecture Boundary (`architecture-v1.md`)](./architecture-v1.md) — UI, Go server (`apps/server-go`), Desktop (`apps/desktop-go`), and boundary contracts.
- [Go Server Core (`GO-SERVER-CORE.md`)](./GO-SERVER-CORE.md) — API endpoints, auth modes, SQLite WAL schema, and runtime flags.
- [Migration Notes (`migration-v1.md`)](./migration-v1.md) — Compatibility guarantees from Node runtime to Go core.
- [Theme & CSS Architecture (`THEME-ARCHITECTURE.md`)](./THEME-ARCHITECTURE.md) — Tokens, Radix UI primitives, and light/dark cascade governance.
- [Studio CSS Governance (`CSS-ARCHITECTURE.md`)](./CSS-ARCHITECTURE.md) — Six-layer explicit `@layer` cascade, AST deduplication, and `!important` ceilings.
- [Naming Lines (`NAMING-LINES.md`)](./NAMING-LINES.md) — Public identity vs legacy adapter compatibility boundaries.
- [Agent Bridge (`AGENT-BRIDGE.md`)](./AGENT-BRIDGE.md) — Read-only `/studio-api/agent/context` integration.

## Provider Adapters / 模型服务商适配

- [Providers Overview (`PROVIDERS.md`)](./PROVIDERS.md)
- [Adapters Index (`adapters/README.md`)](./adapters/README.md)
- [Compatibility Profiles (`adapters/compatibility-profiles.md`)](./adapters/compatibility-profiles.md)
- [OpenAI-Compatible (`adapters/openai-compatible.md`)](./adapters/openai-compatible.md)
- [Google Gemini Native (`adapters/gemini.md`)](./adapters/gemini.md)
- [xAI Grok (`adapters/xai-compatible.md`)](./adapters/xai-compatible.md)
- [NewAPI (`adapters/newapi.md`)](./adapters/newapi.md)
- [Sub2API (`adapters/sub2api.md`)](./adapters/sub2api.md)
- [Upstream Isolation (`adapters/upstream-isolation.md`)](./adapters/upstream-isolation.md)

## Security & Operations / 安全与运维

- [Security Policy & Hardening (`../SECURITY.md`)](../SECURITY.md)
- [Operations Guide (`OPERATIONS.md` / `OPERATIONS.zh-CN.md`)](./OPERATIONS.md)
- [Lite Releases (`LITE-RELEASE.md`)](./LITE-RELEASE.md)
- [Deploy Presets (`../deploy/README.md`)](../deploy/README.md)
