# Repository Instructions for AI Coding Agents

This file provides repository conventions and verification gates for GitHub Copilot and AI coding agents (Claude Code, Codex, Gemini, Grok Build, Cursor) working on **Image Agent Studio**.

## Architecture Boundaries

- **Workstation scope**: Image Agent Studio is strictly the creation workstation layer (single-image workflow, reference/mask editing, infinite canvas branching, storyboard, and durable local asset storage). Do not couple upstream account pools or gateway billing routers into core creation UI.
- **Core runtimes**:
  - Frontend workbench (`React 19` + `Vite 8`): `src/studio/`, `src/gateway/`, `src/styles/`
  - Pure-Go production server (`CGO_ENABLED=0`, SQLite WAL): `apps/server-go/`
  - Pure-Go Windows desktop app (`Edge WebView2`): `apps/desktop-go/`
- **Multi-provider protocol adapters**:
  - Client onboarding presets: `src/studio/providers/presets.js` (`xai` / xAI Grok, OpenAI, Google Gemini, OpenRouter, NewAPI, Sub2API)
  - Go image & async video executors: `apps/server-go/internal/executor/executor.go` and `apps/server-go/internal/executor/video.go` (`AdapterXAIImages`, `AdapterXAIVideos`, OpenAI `/v1/images/*`, native Gemini `/v1beta`)

## Security & Naming Rules

- Never persist manually entered provider API keys outside `sessionStorage`, and never commit secrets, `.env` files, or local `data/` directories.
- Preserve canonical product naming (`Image Agent Studio`) across code, docs, and deployment templates; avoid introducing deprecated naming in user-facing surfaces.
- Keep `src/styles/` CSS cascade layers intact (`mobile-canvas-composer,tokens,base,components,utilities,workbench`).

## Required Verification Gates

Run relevant checks from the repository root before committing:

- Docs / Markdown edits: `npm run check:docs`
- Naming boundaries: `npm run check:naming`
- Provider & xAI contracts: `npm run check:providers`, `npm run check:provider-protocols`, `npm run check:xai`
- Fast full JS/contract gate: `npm run check:fast`
- Repository cleanliness: `npm run check:repo`
- Go server & desktop tests:
  - `apps/server-go`: `go test -count=1 ./...` and `go vet ./...`
  - `apps/desktop-go`: `npm run check:desktop:go`
