# KHOJ — Phase 4 Final Readiness & Stability Report (`MIGRATION_PHASE4_REPORT.md`)

**Date:** 2026-12-30  
**Status:** **Phase 4 Complete** (Phase 5 has **NOT** been started)  
**Scope:** Final product readiness, stability, all 7 portals, cross-restart DB persistence, AI transparency, security hardening, demo tooling, and full verification.

---

## 1. Summary of What Was Inspected

1. **All prior reports & docs:** `MIGRATION_PHASE0_REPORT.md`, `MIGRATION_PHASE1_REPORT.md`, `MIGRATION_PHASE2_REPORT.md`, `PHASE3_AUDIT.md`, `MIGRATION_PHASE3_REPORT.md`, `KHOJ_VIVA_NOTES.md`.
2. **All 7 frontend portals (`/src/portals/`):**
   - `PublicPortalView.tsx` (8 public sub-pages: `home`, `alerts`, `report`, `spotted`, `status`, `partner`, `impact`, `privacy`)
   - `ResponderPortalView.tsx` (case workspace, evidence, tasks, referrals, sightings, AI studio)
   - `SupervisorPortalView.tsx` (two-person approvals, institutions, volunteers/city alerts, AI monitoring, audit log, users)
   - `PartnerPortalView.tsx` (verification lock & org-isolated referrals)
   - `DirectoryView.tsx` (19-entry verified Pakistan emergency directory)
   - `AnalyticsDashboardView.tsx` (KPIs, 14-day trend, Leaflet hotspot map, SLA reminders)
   - `WorkspaceViews.tsx` (`ReportIntakeView`, `GlobalReferralsView`, `GlobalTasksView` Kanban)
3. **AI Transparency & Key Components:** `AgentStudioPanel.tsx`, `PosterGeneratorModal.tsx`, `SightingFinderPanel.tsx`, `VoiceAssistant.tsx`, `src/App.tsx`.
4. **Database & Startup:** `server/db.ts`, `server/config.ts`, `python_backend/config.py`, `python_backend/main.py`, `python_backend/ai_routes.py`, `server.ts`, `scripts/seed-demo.ts`, `data/khoj.sqlite` (read-only).
5. **Live Gemini Status:** Single probe via `scripts/phase0_provider_spike.py` (no repeated 403 retries).

---

## 2. Concrete Fixes Applied in Phase 4

| Area | File | Change Made |
|---|---|---|
| **Security (Critical Catch)** | `server/config.ts`, `python_backend/config.py` | Added `sanitizeModelName` / `_sanitize_model_name` (`^[a-z0-9][a-z0-9._-]{2,63}$`). Prevents an accidental API key or token placed in `GEMINI_MODEL` / `DEEPSEEK_MODEL` from ever being echoed by `/api/v1/health` or `/api/v1/ai/models`. Verified live on port `3000` (`/api/v1/health` now safely reports `"gemini-helium"`). |
| **AI Transparency** | `src/components/PosterGeneratorModal.tsx` | Added an explicit badge distinguishing **`Live AI · <model>`** vs **`Template fallback (no live AI)`** when generating city-targeted social captions, alongside the mandatory human-review note. |
| **AI Transparency** | `src/components/SightingFinderPanel.tsx` | Added explicit **`(deterministic fallback)`** wording when `photoResult.analysis.usedAi === false`, and changed the heuristic match chip from `% match` to **`% clue overlap`** so keyword/color overlap is never mistaken for calibrated AI / facial-ID confidence. |
| **AI Honesty** | `src/components/AgentStudioPanel.tsx` | Replaced `'Live provider ready'` with **`'API key configured (live calls depend on provider quota/billing)'`** so the UI never implies live Gemini calls succeed solely because a key exists on disk. |
| **Terminology Accuracy** | `src/portals/ResponderPortalView.tsx` | Renamed `"Uncertainty confidence matrix"` to **`"Evidence verification matrix"`** because the 4 cells are plain record counts (`Verified`, `Unreviewed`, `Contradicted`, `Unknowns`). |
| **Demo Utility** | `scripts/reset-demo.ts` | Added opt-in CLI utility (`--confirm-reset`) that deletes **only** synthetic demo rows created by `scripts/seed-demo.ts` (`demo-case-1/2`, `demo-rep-1/2`, `demo-vol-1/2`, `demo-sub-1..4`) without touching real records. Tested end-to-end against a temporary SQLite DB and verified refusal without flag. |
| **Persistence Test** | `tests/test_phase4_persistence.py` | Added isolated cross-runtime & cross-restart SQLite test: Node boot (auto schema init) → admin bootstrap → report → case → evidence + real file upload → kill Node → WAL + FK + rollback check → FastAPI boot sharing the exact same SQLite file & Node Bearer token → kill FastAPI → Node restart #2 → all records, session, `scrypt` login, and audit logs survived intact. |
| **Audit Accuracy** | `PHASE4_AUDIT.md` | Corrected FastAPI uvicorn entry point from legacy `python_backend.app:app` to **`python_backend.main:app`**. |

---

## 3. Database & Persistence Verification

- **Path Parity Confirmed:** Both Node (`server/config.ts`) and Python (`python_backend/config.py`) default to:
  - SQLite DB: `/app/applet/data/khoj.sqlite`
  - Private storage: `/app/applet/storage/private`
- **Production/Project DB (`data/khoj.sqlite`) Untouched & Healthy:**
  - Read-only `scripts/phase0_db_check.py`: `27` tables, `12` migrations, `journal_mode: wal`, `busy_timeout: 5000`, read-only write blocked. Only `schema_migrations` (`12`) has rows; all 26 data tables remain empty.
  - `PRAGMA integrity_check;`: `ok`
  - `PRAGMA foreign_key_check;`: `[]` (0 violations)
  - WAL artifacts present: `khoj.sqlite` (4,096 B), `khoj.sqlite-wal` (630,392 B), `khoj.sqlite-shm` (32,768 B).
  - Pre-Phase-1 backup intact: `data/backups/khoj_pre_phase1_20261230T062645Z.sqlite` (397,312 B).
- **Cross-Restart Persistence Verified (`tests/test_phase4_persistence.py` — isolated temp DB):**
  - Fresh Node/Express auto-created all 27 tables and applied 12 migrations.
  - Foreign key violation raised `sqlite3.IntegrityError`.
  - Explicit `BEGIN IMMEDIATE ... ROLLBACK` left zero partial rows.
  - Uploaded attachment file + DB row, case, evidence, admin `scrypt` hash, active session token, and audit log survived **both** a full Node restart and a cross-runtime handoff to Python FastAPI.
  - `PRAGMA integrity_check` == `ok` and `PRAGMA foreign_key_check` == `[]` after both restarts.

---

## 4. Security & Privacy Verification

- Zero `window.alert()`, `window.confirm()`, or `window.open()` in `src/`.
- Auth tokens live strictly in tab memory (no `localStorage` token storage).
- Bidirectional `scrypt` password hashing between Node and Python.
- Model name sanitization blocks accidental secrets in `GEMINI_MODEL` / `DEEPSEEK_MODEL` from appearing on public health endpoints.
- Two-person supervisor approval prevents self-approval and duplicate approver signatures.
- Partner portal enforces strict organization isolation and verification lock.
- Social alert templates strip phone numbers; minor identities stay protected publicly.
- Audit logs redact sensitive fields.
- Hybrid proxy (`PYTHON_AI_PROXY_URL`) strictly allows loopback `http://127.0.0.1` / `http://localhost` only.

---

## 5. Full Test, Lint & Build Results

| Verification Check | Command | Result |
|---|---|---|
| Python Phases 0–4 pytest | `PYTHONPATH=. .venv/bin/pytest tests/test_phase0_fastapi.py tests/test_phase1_foundation.py tests/test_phase2_ai_media.py tests/test_phase3_e2e.py tests/test_phase4_persistence.py -v` | **38 / 38 PASSED** (13.57s) |
| Legacy Python unittest | `PYTHONPATH=. .venv/bin/python -m unittest tests/test_python_khoj.py -v` | **6 / 6 PASSED** (0.598s) |
| Existing Node test suite | `npm test` | **20 / 20 PASSED** (2.65s) |
| TypeScript typecheck | `npm run lint` (`tsc --noEmit`) | **PASS (0 errors)** |
| Production build | `npm run build` (`vite build && esbuild server.ts`) | **PASS** |
| Read-only DB check | `PYTHONPATH=. .venv/bin/python scripts/phase0_db_check.py` | **PASS** (27 tables, 12 migrations, WAL, clean) |
| Demo seed/reset smoke (temp DB) | `DATABASE_PATH=<tmp> npx tsx scripts/seed-demo.ts --confirm-demo && ... reset-demo.ts --confirm-reset` | **PASS** (2 cases, 2 reports, 2 volunteers, 4 subs inserted & removed) |
| Reset guard (no flag) | `npx tsx scripts/reset-demo.ts` | **PASS** (exits safely, refuses without `--confirm-reset`) |
| Live Node health check | `curl http://127.0.0.1:3000/api/v1/health` | **200 OK** (sanitized `"gemini-helium"`, zero secrets leaked) |
| Live Gemini probe (single) | `PYTHONPATH=. .venv/bin/python scripts/phase0_provider_spike.py` | **FAILED — HTTP 403 `permission_denied`** (billing required; not retried) |

---

## 6. Remaining Limitations (Honest Disclosure)

1. **Live Gemini API Billing Block (HTTP 403):** Google rejects live requests with `permission_denied` because free-tier access is unavailable on the current project without billing enabled. Live multi-agent generation, live voice chat, live transcription, and live vision photo-analysis will activate automatically once a billing-enabled key is configured. Until then, KHOJ cleanly reports failures without inventing AI results and uses clearly labeled deterministic fallbacks for TTS (`khoj-tts-standard`), photo-search clue overlap, and bilingual social alert templates.
2. **Environment Variable Misconfiguration Notice:** In the running container environment, `GEMINI_MODEL` contained a key/token-like string rather than a model name (e.g., `gemini-helium`). Defensive sanitization in both backends prevents any leak or breakage, **but the user should verify `GEMINI_MODEL=gemini-helium` and place the actual API key in `GEMINI_API_KEY` inside environment settings**.
3. **DeepSeek Optional Adapter:** `DEEPSEEK_API_KEY` is unset; adapter is tested via mocks only.
4. **Dual-Process SSE:** In hybrid mode (`PYTHON_AI_PROXY_URL`), Node keeps `/api/v1/events` so browser real-time updates work reliably for core mutations.
5. **External SMS/WhatsApp Gateway:** City-wise alert subscriptions are persisted in SQLite, but no live SMS/WhatsApp gateway is connected (clearly labeled in the Supervisor Volunteers & Alerts view).
6. **Clean Start:** `data/khoj.sqlite` is intentionally empty (only `schema_migrations` populated). Use the UI first-run admin bootstrap or opt-in `scripts/seed-demo.ts --confirm-demo` for presentations.

---

## 7. Exact Startup Commands

See `KHOJ_DEMO_GUIDE.md` for the full terminal-by-terminal guide. Quick summary:

- **Main App (Node.js + Frontend, port 3000):** `npm run dev`
- **Production Build & Run:** `npm run build && npm start`
- **Python FastAPI AI Backend (port 8010):** `PYTHONPATH=. .venv/bin/uvicorn python_backend.main:app --host 127.0.0.1 --port 8010`
- **Hybrid Mode (optional):** Set `PYTHON_AI_PROXY_URL=http://127.0.0.1:8010` before starting Node on port `3000`.
- **Synthetic Demo Data (opt-in):** `npx tsx scripts/seed-demo.ts --confirm-demo` / remove with `npx tsx scripts/reset-demo.ts --confirm-reset`.

---

*Phase 4 is complete and ready for university evaluation and viva. Phase 5 has NOT been started.*
