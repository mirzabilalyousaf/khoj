# KHOJ — Phase 3 Report: Live AI Integration, Frontend Integration & End-to-End Validation

**Date:** 2026-12-29  
**Status:** Complete (**Phase 4 has NOT been started**)  
**FastAPI Version:** `0.4.0-phase3` (port `8010`)  
**Existing Node/Express Backend:** Preserved & operational (port `3000`, `dist/server.mjs` rebuilt cleanly)  
**Database:** `data/khoj.sqlite` (27 tables, 12 migrations, WAL mode — untouched and intact)

---

## 1. What Was Already Working

- Phase 0 isolated `.venv/` (Python `3.11.2`), pinned `requirements.txt`, read-only SQLite checks.
- Phase 1 exact schema parity (`27` tables, `12` migrations), bidirectional Node↔Python `scrypt` hashing, DB-backed Bearer sessions, RBAC, partner org isolation, two-person approval enforcement, redacted audit logging, 19-entry emergency directory.
- Phase 2 all six Python AI agents, sequential orchestrator with deterministic duplicate matching, all five media AI services, and permission-filtered SSE broker (`python_backend/realtime.py`).
- All frontend screens (`React 19`, `Vite 8`, `Tailwind CSS v4`, `Leaflet`) calling same-origin `/api/v1/*`.

---

## 2. What Changed in Phase 3

1. **Dedicated `v1beta` Audio Client (`python_backend/media_ai.py`):** Added `_default_audio_genai_client()` using `types.HttpOptions(api_version="v1beta")` for `gemini-3.5-transcribe` and `gemini-3.8-flash-lite-tts`. Fixed the real live `404 NotFoundError` caused by `google-genai==3.12.0` defaulting to `v1`.
2. **Voice Chat Billing Cooldown (`python_backend/media_ai.py`):** Added a 15-minute `_voice_chat_cooldown_until` guard matching TTS, transcription, and photo-search so repeated taps never spam a billing-blocked project.
3. **Contract Parity Fixes (`python_backend/ai_routes.py`):**
   - Added `GET /api/v1/health` (matching `AgentStudioPanel.tsx` expectations — zero secrets).
   - Mounted missing `POST /api/v1/evidence/{evidence_id}/attachments/{attachment_id}/analyze` with auth, roles, case access checks, path-traversal guard, and `201` on success.
   - Fixed failed `POST /cases/{id}/agent-runs` and `POST /agent-runs/{id}/retry` to raise standard `ApiError` (`{ error: { code, message, details: { runId, provider, model, stepTrace } } }`) instead of wrapping failures in `ok_response(...)`.
   - Matched `POST /agent-assessments/{id}/review` contract (accepts `note` or `notes`, allows `pending_review`, logs `case_events`, publishes `agent_run_updated` SSE event, returns `{ id, human_review_status, status, reviewedAt }`).
   - Aligned `201 Created` status codes for agent run trigger, retry, and attachment inspection.
4. **Opt-In Loopback Hybrid Proxy (`server.ts`, `.env.example`):** Added an optional `PYTHON_AI_PROXY_URL` forwarding middleware (strictly restricted to `http://127.0.0.1` / `http://localhost`, 10 MB cap, 60s timeout) that forwards **only** the verified AI and media routes from port `3000` to FastAPI on port `8010` when enabled.
5. **Phase 3 Tests & Docs:** Added `tests/test_phase3_e2e.py`, `PHASE3_AUDIT.md`, `MIGRATION_PHASE3_REPORT.md`, and `KHOJ_VIVA_NOTES.md`. Updated `tests/test_phase2_ai_media.py` for `201` parity and the `v1beta` audio patch.

---

## 3. Route Ownership (Hybrid Architecture)

### Routes Forwarded to FastAPI When `PYTHON_AI_PROXY_URL=http://127.0.0.1:8010`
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

*(FastAPI also serves `GET /health`, `GET /api/v1/health`, and `GET /api/v1/events` independently.)*

### Routes Remaining on Node.js Express (`server/api.ts`) and Why
- **Auth & Sessions** (`/auth/*`): Already verified with `tests/khoj.test.ts`; both backends share identical `scrypt` hashing and SQLite `sessions`.
- **Core CRUD, Uploads, Approvals, Referrals & Community** (~84 routes): Cases, public reports, multipart evidence uploads, attachment downloads, sightings, tasks, two-person approvals, announcements, directory, volunteers, alerts, analytics, SLA, admin. Left on Node to avoid breaking existing flows.
- **Browser SSE (`GET /api/v1/events`)**: Node and FastAPI run as two separate OS processes with separate in-memory SSE brokers. Keeping the browser's SSE connection on Node ensures live notifications for case/evidence/task/approval mutations appear immediately in the UI.

---

## 4. Live Gemini Integration Results (Actual Probes)

> Note: `GEMINI_API_KEY` is configured on the server; `DEEPSEEK_API_KEY` is unset. Keys were never printed, logged, or sent to the browser.

| Capability | Provider / Model | Live Probe Result | Fallback Verified? |
|---|---|---|---|
| Simple text (`interactions.create`) | `gemini-helium` | **BLOCKED — HTTP 403** (`free tier is not available for this project; billing required`) | N/A (returns explicit `503 BILLING_OR_PERMISSION_DENIED`) |
| Structured JSON + `thinking_level="low"` | `gemini-helium` | **BLOCKED — HTTP 403** (same billing restriction) | N/A |
| Agent workflow (6 agents) | `gemini-helium` | **Offline-mocked only** (blocked live by `403`) | Clean failure saved; zero fabricated assessments |
| Voice chat (`POST /api/v1/voice/chat`) | `gemini-helium` | **BLOCKED — `503 CHAT_BILLING_REQUIRED`** (cooldown prevents repeat calls) | Explicit message returned |
| Speech transcription (`POST /api/v1/voice/transcribe`) | `gemini-3.5-transcribe` (`v1beta`) | **BLOCKED — `503 TRANSCRIBE_BILLING_REQUIRED`** (was `404` before `v1beta` fix; now reaches model properly) | Browser dictation fallback remains active on frontend |
| Text-to-speech (`POST /api/v1/voice/tts`) | `gemini-3.8-flash-lite-tts` (`v1beta`) → `khoj-tts-standard` | **Neural skipped (billing); MP3 fallback LIVE OK (`200`, `audio/mpeg`)** | **Yes — live verified** |
| Photo-search (`POST /api/v1/public/cases/photo-search`) | `gemini-helium` → deterministic cues | **AI blocked (`403`); deterministic fallback LIVE OK (`usedAi: false`)** | **Yes — live verified** |
| Social alert (`POST /api/v1/social/generate-alert`) | `gemini-helium` → bilingual template | **AI blocked (`403`); bilingual fallback LIVE OK (`usedAi: false`, Lahore, `#ZainabAlert1099`, phones stripped)** | **Yes — live verified** |
| DeepSeek | `deepseek-chat` / `deepseek-reasoner` | **NOT CONFIGURED — NOT TESTED** | Reports `PROVIDER_NOT_CONFIGURED` |

---

## 5. Automated Test & Build Results

| Check | Command | Result | Duration |
|---|---|---|---|
| Pytest (Phase 0 + 1 + 2 + 3) | `PYTHONPATH=. .venv/bin/pytest tests/test_phase0_fastapi.py tests/test_phase1_foundation.py tests/test_phase2_ai_media.py tests/test_phase3_e2e.py -v` | **37 / 37 passed** | `5.67s` |
| Existing Python Unittest | `PYTHONPATH=. .venv/bin/python -m unittest tests/test_python_khoj.py -v` | **6 / 6 passed** | `0.58s` |
| Existing Node/TS Suite | `npm test` | **20 / 20 passed** | `3.26s` |
| TypeScript Check | `npm run lint` (`tsc --noEmit`) | **0 errors** | `<4s` |
| Production Build | `npm run build` (`vite build && esbuild server.ts`) | **PASS** (`dist/server.mjs` 351.7kb) | `1.33s + 42ms` |
| Loopback Proxy Pattern Check | Inline Node regex test | **12/12 AI routes matched, 5/5 core/SSE routes skipped** | `<1s` |
| Live FastAPI Smoke (`127.0.0.1:8010`) | Ephemeral Uvicorn + `httpx` | `/health` `200`, `/api/v1/health` `200`, `/api/v1/ai/models` `200`, `/api/v1/events` `401` (no auth), `/api/v1/voice/tts` `200` MP3, `/api/v1/social/generate-alert` `200` | `<3s` |
| Live Node Health (`127.0.0.1:3000`) | `GET /api/v1/health` | **HTTP 200** | `<1s` |
| Read-Only DB Check (`data/khoj.sqlite`) | `PYTHONPATH=. .venv/bin/python scripts/phase0_db_check.py` | **OK — untouched** (27 tables, 12 migrations, `schema_migrations: 12`) | `<1s` |

---

## 6. Verified Security & Reliability Checks

- Zero hardcoded API keys; secrets never printed in logs or exposed to the browser.
- Parameterized SQL queries across all Python and Node DB paths; `PRAGMA foreign_keys = ON` verified on every Python connection; SQLite `CHECK` constraints caught invalid test values cleanly.
- Path-traversal protection blocks `../` attachment reads outside `storage/private/`.
- Public social alerts strip personal Pakistani phone numbers and protect minor identities (`#ZainabAlert1099`).
- Hallucinated/cross-case record IDs stripped from Copilot citations and Planning `supporting_evidence_ids`.
- Mandatory `requires_human_review = True` enforced in schema validators (including Intake).
- Two-person approval separation of duties verified (self-approval blocked, duplicate approver blocked, 2 distinct supervisors required).
- Proxy middleware strictly limited to loopback `http://127.0.0.1` / `http://localhost` (SSRF safeguard) with 10 MB body cap.
- SSE broker permission isolation verified (delivers to authorized roles/own org, blocks `public_user` and cross-org `partner_user`).

---

## 7. Remaining Limitations

1. **Gemini Project Billing (`HTTP 403`):** Live text generation, vision extraction, voice chat, neural TTS, and audio transcription remain blocked until billing is enabled on the configured Google Cloud / AI Studio project (or a billed API key is pasted in **Settings > Secrets**).
2. **DeepSeek Unconfigured:** No `DEEPSEEK_API_KEY` set; live DeepSeek calls cannot be tested.
3. **Dual-Process SSE Split:** In hybrid proxy mode, `/api/v1/events` remains on Node so UI updates for case/approval/task edits keep arriving live. Full FastAPI-only cutover belongs to a future phase after the remaining ~84 routes are migrated.
4. **In-Memory Single-Worker State:** Rate limiters, billing cooldown timers, TTS cache, and SSE brokers are in-process (appropriate for a local university demo, not horizontal multi-worker deployment).
5. **Clean Empty Production DB:** `data/khoj.sqlite` intentionally holds schema only (`schema_migrations: 12`). All automated demo workflows ran against isolated temporary databases.
6. **Port `8010` vs `8000`:** Container port `8000` is reserved by the platform environment; FastAPI defaults to `8010`.

---

## 8. Commands to Run KHOJ & Demonstrate

```bash
# 1. Start Python FastAPI AI Backend (port 8010)
.venv/bin/uvicorn python_backend.main:app --host 127.0.0.1 --port 8010

# 2. Start Express + Vite Frontend (port 3000) — hybrid mode forwarding AI/media routes to FastAPI
PYTHON_AI_PROXY_URL=http://127.0.0.1:8010 npm run dev

# Or run standalone Node/Express mode (no proxy needed):
npm run dev

# 3. Run all automated verification suites
PYTHONPATH=. .venv/bin/pytest tests/test_phase0_fastapi.py tests/test_phase1_foundation.py tests/test_phase2_ai_media.py tests/test_phase3_e2e.py -v
PYTHONPATH=. .venv/bin/python -m unittest tests/test_python_khoj.py -v
npm test
npm run lint
npm run build
```

**Short Demo Flow:**
1. Open the app at `http://localhost:3000` and register the first account (automatically becomes `admin` via atomic first-run bootstrap) or use demo accounts if enabled locally.
2. Create a synthetic missing-person case and upload a sample evidence file (e.g. a text receipt).
3. Open **Agent Studio** and run multi-agent analysis — observe the sequential step trace (or clean `503 BILLING_OR_PERMISSION_DENIED` banner if billing is still disabled).
4. Review advisory outputs (`accepted` / `needs_revision` / `rejected`), open **Social Alert Kit** to demonstrate live bilingual Lahore alert generation with phone-number redaction, and test **Voice TTS** MP3 playback.
5. Note clearly to the instructor which data is synthetic and which AI features are live vs running deterministic fallbacks due to API billing limits.
