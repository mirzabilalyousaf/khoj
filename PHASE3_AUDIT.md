# KHOJ — Phase 3 Mandatory Initial Audit

**Date:** 2026-12-29  
**Scope:** Live Gemini verification, FastAPI vs Node/Express contract audit, frontend `/api/v1` dependency map, and security/reliability check prior to Phase 3 changes.

---

## 1. Current Architecture Summary

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Leaflet. All browser requests go through `src/lib/api.ts` to same-origin `/api/v1/*` with an **in-memory Bearer token** (no cookies, no `localStorage` tokens). Realtime updates use `fetch('/api/v1/events')` SSE streaming.
- **Node/Express Backend (`server.ts`, `server/api.ts`):** Port `3000`. Serves Vite dev middleware (or `dist/` in prod) and **99 REST routes** under `/api/v1/*`, backed by `data/khoj.sqlite`.
- **Python FastAPI Backend (`python_backend/main.py`, `python_backend/ai_routes.py`):** Port `8010`. Mounts Phase 0/1 health & spike routes plus **13 Phase 2 AI/media/SSE routes**.
- **Database:** `data/khoj.sqlite` (`WAL` mode, 27 tables, 12 migrations, `PRAGMA foreign_keys = ON` enforced on Python connections). All 26 data tables are currently empty (`schema_migrations: 12` only).
- **Private Storage:** `storage/private/` (currently empty; path-traversal protection verified in Python).

---

## 2. Live Gemini API Probe Results (Pre-Fix)

Using `GEMINI_API_KEY` from the server environment (never printed or exposed) via `google-genai==3.12.0` (`scripts/phase0_provider_spike.py` and single-shot non-retried per-service probes):

| Service | Provider / Model | Actual Live Result | Root Cause |
|---|---|---|---|
| Simple text (`interactions.create`) | `gemini-helium` | **BLOCKED (HTTP 403)** | `PermissionDeniedError`: "The Gemini API free tier is not available for this project. To use the Gemini API, please set up billing..." |
| Structured JSON + `thinking_level="low"` | `gemini-helium` | **BLOCKED (HTTP 403)** | Same project billing restriction |
| Voice chat (`media_ai.run_voice_chat`) | `gemini-helium` | **BLOCKED (`503 CHAT_BILLING_REQUIRED`)** | Same project billing restriction (no secret leaked) |
| Text-to-speech (`media_ai.synthesize_speech_tts`) | `gemini-3.8-flash-lite-tts` → fallback `khoj-tts-standard` | **WORKING LIVE via fallback (`audio/mpeg`, 26,112 b64 chars)** | Neural TTS skipped/failed; MP3 backup succeeded cleanly |
| Speech transcription (`media_ai.transcribe_audio`) | `gemini-3.5-transcribe` | **ERROR (`502 TRANSCRIBE_FAILED`, `NotFoundError`)** | **`v1beta` mismatch:** `google-genai==3.12.0` defaults to `v1`, while `gemini-3.5-transcribe` and `gemini-3.8-flash-lite-tts` require `api_version="v1beta"` |
| Photo search (`media_ai.run_photo_search`) | `gemini-helium` → deterministic cues | **FALLBACK WORKING (`usedAi: false`)** | Billing restriction detected; explicit caveat returned; deterministic color/keyword matcher ran |
| Social alert (`media_ai.generate_social_alert`) | `gemini-helium` → bilingual template | **FALLBACK WORKING (`usedAi: false`)** | Bilingual EN/UR alert generated for Lahore with `#ZainabAlert1099` and zero phone numbers |
| DeepSeek | `deepseek-chat` / `deepseek-reasoner` | **NOT CONFIGURED — NOT TESTED** | `DEEPSEEK_API_KEY` is unset |

---

## 3. Contract Gaps Found Between Node (`server/api.ts`) & FastAPI (`python_backend/ai_routes.py`)

| # | Area | Finding | Fix Required in Phase 3 |
|---|---|---|---|
| 1 | **Missing FastAPI route** | `POST /api/v1/evidence/{evidence_id}/attachments/{attachment_id}/analyze` exists in `server/api.ts:4460` and `agents/orchestrator.py:run_attachment_analysis`, and is called by `src/portals/ResponderPortalView.tsx:566`, **but is not mounted in `python_backend/ai_routes.py`**. | Mount route in `ai_routes.py` with auth, role, `assert_case_access`, and `201`/`ApiError` parity. |
| 2 | **Missing FastAPI route** | `GET /api/v1/health` is called by `src/components/AgentStudioPanel.tsx:122` to populate `modelCatalog`, `providers`, `activeProvider`, and `needsBootstrap`. FastAPI only exposes root `/health` and `/api/v1/ai/models`. | Add `GET /api/v1/health` in `ai_routes.py` matching Node's exact JSON shape (no secrets). |
| 3 | **Failed agent-run envelope bug** | `POST /cases/{case_id}/agent-runs` and `POST /agent-runs/{run_id}/retry` in `ai_routes.py` return `ok_response(result, status_code=502/503)` on failure instead of `{ error: { code, message, details } }`. `src/lib/api.ts:55` expects `json.error.code` and `json.error.message`. | Raise `ApiError` on failure with `details={runId, provider, model, stepTrace}`. Return `201` on success. |
| 4 | **Assessment review contract drift** | Node accepts `status` in `['accepted','rejected','needs_revision','pending_review']` + optional `note`, inserts a `case_events` row, publishes `agent_run_updated`, and returns `{ id, human_review_status }`. FastAPI accepted `notes`, skipped `case_events`/SSE, and returned `{ id, status, reviewedAt }`. | Support both `note` and `notes`, allow `pending_review`/`edited`, log `case_events`, publish SSE, return `{ id, human_review_status, status, reviewedAt }`. |
| 5 | **Audio `v1beta` client missing** | `python_backend/media_ai.py` initializes `genai.Client(api_key=...)` on default `v1`, causing `gemini-3.5-transcribe` to return `404 NotFoundError` instead of reaching the model/billing gate. | Add `_default_audio_genai_client()` using `types.HttpOptions(api_version="v1beta")` for `gemini-3.5-transcribe` and `gemini-3.8-flash-lite-tts`. |
| 6 | **Hybrid voice-chat cooldown** | `run_voice_chat` immediately returns `503 CHAT_BILLING_REQUIRED` on 403 but lacks a cooldown timer, meaning repeated user taps hit Google's API repeatedly. | Add 15-minute `_voice_chat_cooldown_until` matching TTS/transcribe/photo-search. |
| 7 | **Supervisor agent runs list** | `src/portals/SupervisorPortalView.tsx:114` calls `GET /api/v1/admin/agent-runs`, which is still on Node. | Mount `GET /api/v1/admin/agent-runs` in FastAPI or clearly leave on Node. (Keeping it on Node keeps scope tight; SQLite WAL is shared.) |

---

## 4. Frontend Workflow Ownership Map (99 Total Node Routes)

- **Move / Route to FastAPI (verified AI & media routes, optional proxy via `PYTHON_AI_PROXY_URL`):**
  - `GET /api/v1/health` (read-only AI readiness & catalog)
  - `GET /api/v1/ai/models`
  - `POST /api/v1/cases/:caseId/agent-runs`
  - `GET /api/v1/cases/:caseId/agent-runs`
  - `GET /api/v1/agent-runs/:runId`
  - `POST /api/v1/agent-runs/:runId/retry`
  - `POST /api/v1/agent-assessments/:assessmentId/review`
  - `POST /api/v1/cases/:caseId/agent-ask`
  - `POST /api/v1/evidence/:evidenceId/attachments/:attachmentId/analyze`
  - `POST /api/v1/public/cases/photo-search`
  - `POST /api/v1/voice/tts`
  - `POST /api/v1/voice/transcribe`
  - `POST /api/v1/voice/chat`
  - `POST /api/v1/social/generate-alert`
- **Remain on Node.js Express (`server/api.ts`) for Phase 3 (and why):**
  - **Auth & Sessions** (`/auth/login`, `/auth/register`, `/auth/logout`, `/auth/me`, `/auth/demo-*`) — full parity tests already exist in `tests/khoj.test.ts`; both backends share identical `scrypt` hashing and SQLite `sessions` table.
  - **Core CRUD, Uploads, Approvals, Referrals & Community** (~84 routes: cases, reports, evidence multipart upload, attachments download, sightings, tasks, two-person approvals, announcements, directory, volunteers, alerts, analytics, SLA, admin) — intentionally out of scope for blind cutover to avoid breaking existing workflows.
  - **Browser SSE (`GET /api/v1/events`)** — in a dual-process setup, Node's in-memory SSE broker and FastAPI's in-memory SSE broker are separate OS processes. Keeping the browser SSE connection on Node ensures live updates for case/evidence/approval/task mutations appear immediately in the UI, while FastAPI's `GET /api/v1/events` remains implemented and verified for single-backend cutover in a future phase.
