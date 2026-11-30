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
- [Multi-Client Sync Architecture (`MULTI-CLIENT-ARCHITECTURE.md`)](./MULTI-CLIENT-ARCHITECTURE.md) — Cross-tab, session isolation, and state sync boundaries.
- [Go Server Core (`GO-SERVER-CORE.md`)](./GO-SERVER-CORE.md) — API endpoints, auth modes, SQLite WAL schema, and runtime flags.
- [Migration Notes (`migration-v1.md`)](./migration-v1.md) — Compatibility guarantees from Node runtime to Go core.
- [Theme & CSS Architecture (`THEME-ARCHITECTURE.md`)](./THEME-ARCHITECTURE.md) — Tokens, Radix UI primitives, and light/dark cascade governance.
- [Studio CSS Governance (`CSS-ARCHITECTURE.md`)](./CSS-ARCHITECTURE.md) — Six-layer explicit `@layer` cascade, AST deduplication, and `!important` ceilings.
- [Naming Lines (`NAMING-LINES.md`)](./NAMING-LINES.md) — Public identity vs legacy adapter compatibility boundaries.
- [Agent Bridge (`AGENT-BRIDGE.md`)](./AGENT-BRIDGE.md) — Read-only `/studio-api/agent/context` integration.
- [UI & Frontend Config Notes (`UI-FRONTEND-CONFIG-NOTES.zh-CN.md`)](./UI-FRONTEND-CONFIG-NOTES.zh-CN.md) — 前端配置结构与表单行为说明（中文）。

## Provider Adapters & Templates / 服务商适配与提示词模板

- [Providers Overview (`PROVIDERS.md`)](./PROVIDERS.md)
- [Adapters Index (`adapters/README.md`)](./adapters/README.md)
- [Compatibility Profiles (`adapters/compatibility-profiles.md`)](./adapters/compatibility-profiles.md)
- [OpenAI-Compatible (`adapters/openai-compatible.md`)](./adapters/openai-compatible.md)
- [Google Gemini Native (`adapters/gemini.md`)](./adapters/gemini.md)
- [xAI Grok (`adapters/xai-compatible.md`)](./adapters/xai-compatible.md)
- [NewAPI (`adapters/newapi.md`)](./adapters/newapi.md)
- [Sub2API (`adapters/sub2api.md`)](./adapters/sub2api.md)
- [Upstream Isolation (`adapters/upstream-isolation.md`)](./adapters/upstream-isolation.md)
- [Community Prompt Templates (`templates.md`)](./templates.md) — 社区开源提示词模板与 JSON 示例（CC BY 4.0）

## Security, Operations & Community / 安全、运维与社区

- [Security Policy & Hardening (`../SECURITY.md`)](../SECURITY.md)
- [Contributing Guide (`CONTRIBUTING.md` / `CONTRIBUTING.zh-CN.md`)](../CONTRIBUTING.md) ([中文](../CONTRIBUTING.zh-CN.md))
- [Operations & Admin Console Guide (`OPERATIONS.md`)](./OPERATIONS.md) / [运维与管理后台手册 (`OPERATIONS.zh-CN.md`)](./OPERATIONS.zh-CN.md)
- [Public Route Smoke (`PUBLIC-ROUTE-SMOKE.zh-CN.md`)](./PUBLIC-ROUTE-SMOKE.zh-CN.md) — 公网路由回归验证指南（中文）
- [Lite Releases (`LITE-RELEASE.md`)](./LITE-RELEASE.md)
- [Deploy Presets (`../deploy/README.md`)](../deploy/README.md)
- [Acknowledgements (`ACKNOWLEDGEMENTS.md` / `ACKNOWLEDGEMENTS.zh-CN.md`)](./ACKNOWLEDGEMENTS.md) ([中文](./ACKNOWLEDGEMENTS.zh-CN.md))
