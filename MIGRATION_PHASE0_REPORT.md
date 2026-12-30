# KHOJ — Phase 0: Runtime Setup & Technical Spike Report

**Date:** 2026-12-29  
**Phase Status:** Phase 0 complete (with live Gemini billing blocker documented below). **Phase 1 has NOT been started.**  
**Existing Runtime Impact:** Node.js/Express backend (`port 3000`), React frontend, existing Python stdlib modules, existing tests, and `data/khoj.sqlite` remain completely untouched and operational.

---

## 1. Actual Runtime Configuration Summary

| Component | Verified Value / State |
| :--- | :--- |
| Python Runtime | Python `3.11.2` (`/usr/bin/python3`) |
| Virtual Environment | Isolated `.venv/` created with `python3 -m venv --without-pip .venv` (system Python lacks `ensurepip`); `pip 26.3.1` bootstrapped inside `.venv/` only |
| Primary Node Backend | Express 4 + Vite 8 + React 19 + TS running on `http://127.0.0.1:3000` (`GET /api/v1/health` → `HTTP 200`) |
| Container Port Conflict | **`127.0.0.1:8000` is occupied by an existing container service** returning `{"status": "healthy"}` on `/health` and `HTTP 401 {"error": "Unauthorized: Missing Authorization header"}` on other paths. Phase 0 live Uvicorn verification used `127.0.0.1:8010`. |
| Database | `data/khoj.sqlite` (`journal_mode=wal`, `busy_timeout=5000`, `27` tables, `12` migrations) |
| Private Storage | `storage/private/` exists and is currently empty (`0` files) |
| Env: `GEMINI_API_KEY` | Configured (`True`) — value never logged or printed |
| Env: `DEEPSEEK_API_KEY` | Not configured (`False`) |
| Env: `USE_PYTHON_AGENTS` | Unset (`None`) |
| Git Repository | Not initialized (`fatal: not a git repository`) |

---

## 2. Created Files List

| Path | Purpose |
| :--- | :--- |
| `python_backend/main.py` | Minimal Phase 0 FastAPI entry point (`GET /health`, `GET /api/v1/spike/ping`, `GET /api/v1/spike/error`), CORS, `X-Request-Id` middleware, standardized JSON envelopes, exception handlers, clean `lifespan`, read-only SQLite ping |
| `scripts/phase0_db_check.py` | Strictly read-only SQLite (`file:...?mode=ro`) connectivity, write-block, PRAGMA, table, migration, and row-count inspection script |
| `scripts/phase0_provider_spike.py` | Isolated Gemini (`google-genai` SDK `client.interactions.create`) and DeepSeek (`httpx`) compatibility spike; marks audio/TTS/transcription explicitly untested |
| `tests/test_phase0_fastapi.py` | 6 offline pytest checks verifying FastAPI envelopes, `X-Request-Id`, health secret hygiene, read-only SQLite write blocking, and unconfigured provider reporting |
| `MIGRATION_PHASE0_REPORT.md` | This technical spike report |

*(Note: `.venv/` was also created locally and ignored via `.gitignore`.)*

---

## 3. Modified Files List

| Path | Change Summary |
| :--- | :--- |
| `.gitignore` | Appended `.venv/`, `__pycache__/`, `*.py[cod]`, `.pytest_cache/` |
| `requirements.txt` | Replaced commented optional dependencies with the 8 pinned Phase 0 packages |

No Express (`server.ts`, `server/*`), React (`src/*`), existing Python stdlib (`agents/*`, pre-existing `python_backend/*.py`), or existing test files were modified.

---

## 4. Pinned Python Dependency Manifest

Direct dependencies pinned in `requirements.txt` and installed solely inside `.venv/`:

```text
fastapi==0.170.4
uvicorn==0.58.0
pydantic==2.14.4
python-multipart==0.0.37
google-genai==3.12.0
httpx==0.29.0
python-dotenv==1.2.5
pytest==9.2.0
```

Notable transitive packages observed via `.venv/bin/pip freeze`: `starlette==1.11.2`, `anyio==4.17.0`, `pydantic_core==2.50.5`, `google-auth==2.63.7`, `cryptography==51.0.1`, `websockets==17.4`, `tenacity==9.1.4`, `requests==2.34.2`.

---

## 5. FastAPI Application Summary & Dual Local Dev Commands

- **Entry point:** `python_backend/main.py` (`app`)
- **Version:** `0.1.0-phase0`
- **Features implemented:**
  - `load_dotenv()` for environment loading without committing secrets
  - `CORSMiddleware` driven by `CORS_ORIGINS` (default `http://localhost:3000,http://127.0.0.1:3000`), `allow_credentials=False` (matching frontend in-memory Bearer token auth)
  - `X-Request-Id` HTTP middleware (echoes incoming header up to 128 chars or generates UUIDv4)
  - Standard success envelope: `{ "data": ..., "meta": { "request_id": "..." } }`
  - Standard error envelope: `{ "error": { "code": "...", "message": "...", "details": ... }, "meta": { "request_id": "..." } }`
  - Global exception handlers for `StarletteHTTPException`, `RequestValidationError` (`422`), and unhandled `Exception` (`500`)
  - Minimal `lifespan` hook (does not create, alter, or migrate SQLite)
  - Read-only SQLite check inside `GET /health` without exposing filesystem paths or secret values

### Dual Local Development Commands

Keep the existing Node.js/Express server managed on port `3000`:

```bash
# Node/Express (existing dev server)
npm run dev
```

Run the Phase 0 FastAPI spike alongside it on a non-conflicting port (use `8010` in this container since `8000` is occupied by a platform service):

```bash
# Python FastAPI Phase 0 spike
.venv/bin/uvicorn python_backend.main:app --host 127.0.0.1 --port 8010
```

---

## 6. Health Endpoint Output (Live Uvicorn on `127.0.0.1:8010`)

- **Request:** `GET http://127.0.0.1:8010/health`
- **Status:** `HTTP 200`
- **Header:** `X-Request-Id: 6ad987fe-18c6-4627-a9b0-fc401be1c1a2`

```json
{
  "data": {
    "status": "ok",
    "service": "khoj-python-backend",
    "version": "0.1.0-phase0",
    "environment": "development",
    "database": {
      "reachable": true,
      "mode": "read_only",
      "table_count": 27,
      "journal_mode": "wal"
    },
    "providers": {
      "gemini_configured": true,
      "deepseek_configured": false
    }
  },
  "meta": {
    "request_id": "6ad987fe-18c6-4627-a9b0-fc401be1c1a2"
  }
}
```

Verified hygiene: no API keys, tokens, credentials, or internal filesystem paths appear in the response body.

---

## 7. SQLite Read-Only Connectivity Verification Report

Command: `PYTHONPATH=. .venv/bin/python scripts/phase0_db_check.py` (exit `0`)

| Check | Result |
| :--- | :--- |
| Mode | `read_only` (`file:<path>?mode=ro`) |
| Write Protection | `write_blocked: true` (`OperationalError: attempt to write a readonly database`) |
| `PRAGMA journal_mode` | `wal` |
| `PRAGMA busy_timeout` | `5000` ms |
| `PRAGMA foreign_keys` (default on new connection) | **`0` (OFF)** |
| `PRAGMA foreign_keys` (after explicit `ON`) | `1` (ON) |
| Total Application Tables | `27` |
| Applied Migrations (`schema_migrations`) | `12` (`1` through `12`) |
| Non-empty Tables | `{"schema_migrations": 12}` (all 26 data tables have `0` rows) |

**All 27 verified tables:**
`agent_assessments`, `agent_runs`, `alert_subscriptions`, `approval_decisions`, `approval_requests`, `attachments`, `audit_logs`, `case_events`, `case_playbook_items`, `cases`, `emergency_centers`, `evidence`, `notifications`, `organization_members`, `organizations`, `profiles`, `referrals`, `report_photos`, `reports`, `schema_migrations`, `search_zones`, `sessions`, `sightings`, `sla_reminders`, `social_announcements`, `verification_tasks`, `volunteers`.

**Critical Phase 1 Requirement:** Every fresh Python SQLite connection MUST execute `PRAGMA foreign_keys = ON;` and `PRAGMA busy_timeout = 5000;`.

---

## 8. Gemini SDK Compatibility Report

Command: `PYTHONPATH=. .venv/bin/python scripts/phase0_provider_spike.py` (exit `0`)

| Capability | Status | Evidence |
| :--- | :--- | :--- |
| `google-genai` SDK Import & Init | **PASS** | `google-genai==3.12.0`, `sdk_import_ok: true` |
| `client.interactions.create` API Presence | **PASS** | `has_interactions_api: true` |
| Live Text Interaction (`gemini-helium`) | **BLOCKED (Billing/403)** | `273.1 ms` — `PermissionDeniedError: Error code: 403` (`The Gemini API free tier is not available for this project. To use the Gemini API, please set up billing to upgrade to the paid tier at https://aistudio.google.com/billing.`) |
| Live Structured JSON + `thinking_level="low"` | **BLOCKED (Billing/403)** | `226.3 ms` — same `403 permission_denied` project billing restriction |
| Audio / TTS / Transcription (`gemini-3.8-flash-lite-tts`, `gemini-3.5-transcribe`) | **NOT TESTED** | `audio_tts_transcription_tested: false` — cannot be inferred from text checks |
| Legacy `agents/providers.py` Compatibility Gap | **DOCUMENTED (Fix in Phase 2)** | Existing `agents/providers.py` calls raw REST `:generateContent` instead of `google-genai` `interactions.create`, and ignores `thinking_level` |

**Interpretation:** Outbound HTTPS connectivity, `google-genai==3.12.0` SDK installation, and `client.interactions.create` call wiring are verified. Actual live text and structured JSON inference cannot pass until billing is enabled on the configured Google Cloud / AI Studio project (or a billed API key is supplied).

---

## 9. DeepSeek Compatibility Report

- **Status:** **`NOT CONFIGURED — NOT TESTED`**
- `DEEPSEEK_API_KEY` is not present in the environment (`configured: false`, `reachable: false`, default model `deepseek-chat`).
- No outbound request was sent to DeepSeek.

---

## 10. API Envelope Demonstration (Live Uvicorn on `127.0.0.1:8010`)

### Success Response — `GET /api/v1/spike/ping`
Sent header: `X-Request-Id: live-smoke-001`  
Received: `HTTP 200`, `X-Request-Id: live-smoke-001`

```json
{
  "data": {
    "pong": true,
    "runtime": "fastapi",
    "version": "0.1.0-phase0"
  },
  "meta": {
    "request_id": "live-smoke-001"
  }
}
```

### Error Response — `GET /api/v1/spike/error`
Received: `HTTP 400`, `X-Request-Id: 283526ae-1813-456f-a0d1-9a05b5e09499`

```json
{
  "error": {
    "code": "SPIKE_TEST_ERROR",
    "message": "Simulated Phase 0 error envelope verification.",
    "details": {
      "field": "demo",
      "reason": "intentional_spike_error"
    }
  },
  "meta": {
    "request_id": "283526ae-1813-456f-a0d1-9a05b5e09499"
  }
}
```

### Frontend `/api/v1` Compatibility Note
The existing React frontend (`src/lib/api.ts`) sends all requests to `/api/v1/*` with an in-memory Bearer token (`Authorization` header, no cookies/localStorage), consumes SSE via `fetch('/api/v1/events')`, and submits one `multipart/form-data` upload route (`POST /cases/:caseId/evidence`). **Phase 1 must preserve the frontend's exact existing JSON response shapes on migrated routes** (or adapt `src/lib/api.ts` explicitly in a coordinated cutover) rather than silently breaking callers with `{ data, meta }` wrappers.

---

## 11. Automated Test Results

| Suite | Command | Passed | Failed | Skipped | Credential-Dependent | Duration |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| Phase 0 FastAPI Spike (`tests/test_phase0_fastapi.py`) | `PYTHONPATH=. .venv/bin/pytest tests/test_phase0_fastapi.py -v` | **6** | 0 | 0 | 0 (all offline) | 0.78 s |
| Existing Python Suite (`tests/test_python_khoj.py`) | `PYTHONPATH=. .venv/bin/python -m unittest tests/test_python_khoj.py -v` | **6** | 0 | 0 | 0 | 0.31 s |
| Existing Node Suite (`tests/khoj.test.ts`) | `npm test` | **20** | 0 | 0 | 0 | 2.11 s |
| Live Uvicorn Smoke Check (`127.0.0.1:8010`) | Ephemeral Uvicorn + `urllib` | **3** (`/health`, `/spike/ping`, `/spike/error`) | 0 | 0 | 0 | < 3 s |
| Node Live Health Check (`127.0.0.1:3000`) | `GET /api/v1/health` | **1** | 0 | 0 | 0 | < 1 s |
| Live Gemini Spike (`scripts/phase0_provider_spike.py`) | `PYTHONPATH=. .venv/bin/python scripts/phase0_provider_spike.py` | 0 (SDK init passed) | **2** (403 billing required) | 0 | Yes (`GEMINI_API_KEY`) | ~0.50 s |
| Live DeepSeek Spike (`scripts/phase0_provider_spike.py`) | Included above | 0 | 0 | **1** (`NOT CONFIGURED — NOT TESTED`) | Yes (`DEEPSEEK_API_KEY`) | 0 s |

---

## 12. Unresolved Blockers & Risks

1. **Gemini Project Billing (Blocker for Live AI Verification):** `GEMINI_API_KEY` is configured, and `google-genai==3.12.0` reaches the API cleanly, but Google returns `HTTP 403 permission_denied` because free tier is unavailable on this project without billing enabled.
2. **Container Port `8000` Collision:** `127.0.0.1:8000` is occupied by an existing platform service. `python_backend/config.py` currently defaults `PYTHON_PORT` to `8000`; Phase 1 should update the default or document `PYTHON_PORT=8010` during dual-runtime development.
3. **Platform Runtime Startup Expectations:** AI Studio's managed dev/deploy runtime expects the web server on port `3000` via `npm run dev` / `npm start` (`dist/server.mjs`). Full cutover to FastAPI will require a reverse-proxy/startup strategy so port `3000` serves both the built frontend and `/api/v1/*`.
4. **Audio / TTS / Transcription Untested:** `server/api.ts` performs direct Gemini calls using `gemini-3.8-flash-lite-tts` and `gemini-3.5-transcribe`. Compatibility in `google-genai==3.12.0` remains untested.
5. **Legacy `agents/providers.py` Gap:** Current Python agents use raw REST `:generateContent` and drop `thinking_level`, whereas Node uses `@google/genai` `interactions.create`.
6. **System Python Missing `ensurepip`:** Future reproducible Docker/container builds must install `python3-venv` (or bootstrap `pip` inside `.venv/`) explicitly.
7. **DeepSeek Unconfigured:** `DEEPSEEK_API_KEY` is unset; DeepSeek adapter cannot be live-tested until supplied.
8. **Known Pre-Existing Code Defects (Not Fixed in Phase 0):**
   - `python_backend/db.py` covers only `13/27` tables; `python_backend/app.py` covers `9/99` routes; `python_backend/directory.py` covers `16/19` emergency centers.
   - `server/api.ts` inserts an evidence DB row before validating `req.file` and swallows Python `ProviderError` details inside a generic `catch {}`.
   - `agents/orchestrator.py` does not emit SSE events.
   - `agents/schemas.py` uses `bool(...)` rather than forcing `True` on `requires_human_review`.
9. **No Git History:** Workspace is not currently a Git repository, making rollback diffs harder if Phase 1 makes wide edits.

---

## 13. Recommended Phase 1 Implementation Sequence

*(Do NOT begin until explicitly approved.)*

1. **Database & Config Foundation:** Align `python_backend/db.py` with all 27 tables and 12 migrations (without altering existing schema), enforce `PRAGMA foreign_keys = ON;` + `PRAGMA busy_timeout = 5000;` on every connection, and resolve the default `PYTHON_PORT` (`8010` for dual-dev or `3000` at cutover).
2. **Auth, Sessions & RBAC Parity:** Port scrypt password verification, Bearer-token DB sessions, bootstrap admin promotion, organization verification lock, and audit logging with exact HTTP status codes and payloads expected by `src/lib/api.ts`.
3. **Core Public & Case REST Routes (Batch 1):** Migrate health, bootstrap, auth, public reporting/duplicate-check/status lookup, directory (all 19 centers), and case CRUD routes—matching exact JSON shapes used by the frontend.
4. **Evidence Upload, Security Fix & SSE:** Implement `POST /cases/:caseId/evidence` (`python-multipart`, validating file size/MIME **before** DB insert) and Bearer-header SSE streaming on `GET /api/v1/events`.
5. **Phase 2 (Separate After Phase 1 Sign-off):** Refactor `agents/providers.py` to `google-genai` `interactions.create` with `thinking_level`, verify billing-enabled live Gemini + audio/TTS/STT spikes, force `requires_human_review = True`, and wire orchestrator SSE progress events.
