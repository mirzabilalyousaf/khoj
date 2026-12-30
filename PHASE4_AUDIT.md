# KHOJ — Phase 4 Pre-Fix Audit (`PHASE4_AUDIT.md`)

**Date:** 2026-12-30  
**Scope:** Final product readiness, stability, all 7 portal views, database persistence, hybrid proxy, AI transparency, security safeguards, and live Gemini status check.  
**Note:** Read-only audit conducted before applying Phase 4 fixes. `data/khoj.sqlite` was NOT modified.

---

## 1. Existing Architecture & Startup Verification

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Leaflet, Lucide React.
- **Primary Backend (Node.js / Express 4):** Port `3000` (`npm run dev` / `npm start` -> `node dist/server.mjs`). Auto-initializes SQLite schema and runs all 12 migrations on boot via `server/db.ts`.
- **AI Backend (Python / FastAPI):** Port `8010` (`PYTHONPATH=. .venv/bin/uvicorn python_backend.main:app --host 127.0.0.1 --port 8010`). Port `8000` is occupied by an existing container service.
- **Hybrid Proxy (`server.ts`):** Opt-in loopback-only (`http://127.0.0.1:...` or `http://localhost:...`) via `PYTHON_AI_PROXY_URL`. Forwards 13 verified AI/media routes to FastAPI and returns `502 PYTHON_BACKEND_UNREACHABLE` if FastAPI is offline. Intentionally keeps `/api/v1/events` (SSE) on Express so browser updates for cases, evidence, tasks, and approvals stream reliably.
- **Database Parity:** Both `server/config.ts` and `python_backend/config.py` resolve to the exact same default paths:
  - DB: `/app/applet/data/khoj.sqlite` (`journal_mode = wal`, `busy_timeout = 5000`, `PRAGMA foreign_keys = ON`)
  - Private storage: `/app/applet/storage/private`
- **Read-Only `data/khoj.sqlite` Health Check:**
  - `data/khoj.sqlite` (`4,096` B header) + `khoj.sqlite-wal` (`630,392` B) + `khoj.sqlite-shm` (`32,768` B) present — expected SQLite WAL layout.
  - Pre-Phase-1 backup intact: `data/backups/khoj_pre_phase1_20261230T062645Z.sqlite` (`397,312` B).
  - `scripts/phase0_db_check.py`: `27` tables, `12` migrations, `WAL`, read-only write blocked (`OperationalError`). Only `schema_migrations` (`12`) is non-empty; all 26 data tables are empty.
  - `PRAGMA integrity_check;`: `[('ok',)]`.
  - `PRAGMA foreign_key_check;`: `[]` (zero violations).
- **Demo Data Script Check:**
  - `scripts/seed-demo.ts` already exists and is strictly opt-in (`--confirm-demo`); never imported or auto-run by `server.ts`.
  - Creates clearly tagged synthetic rows (`demo-rep-1/2`, `demo-case-1/2` with `is_synthetic = 1`, `demo-vol-1/2`, `demo-sub-1..4`).
  - **Gap:** No paired opt-in `scripts/reset-demo.ts` utility exists to cleanly remove only those synthetic demo rows after a viva/demo.

---

## 2. Live Gemini Provider Status (Single Probe)

- `GEMINI_API_KEY`: Configured (`true`) server-side only (never exposed to frontend).
- `DEEPSEEK_API_KEY`: Not configured (`false`).
- Single live probe (`scripts/phase0_provider_spike.py`):
  - `google-genai` version: `3.12.0`, `has_interactions_api: true`.
  - Text & structured JSON probe: **`FAILED` — HTTP `403 permission_denied`** (`The Gemini API free tier is not available for this project. To use the Gemini API, please set up billing to upgrade to the paid tier at https://aistudio.google.com/billing`).
  - Did **not** retry repeatedly after receiving `403`.
- Deterministic media fallbacks remain ready (TTS `khoj-tts-standard` MP3, photo-search visual-cue/color matching, bilingual social-alert template generator with phone stripping).

---

## 3. Audit of All 7 Frontend Portal Views (`/src/portals/`)

| Portal File | Route / Sections | Auth & Role Gate | Loading / Empty / Error States | Findings |
|---|---|---|---|---|
| `PublicPortalView.tsx` (3,526 lines) | `/`, `/alerts`, `/report`, `/spotted`, `/status`, `/partner`, `/impact`, `/privacy` | Public access; private lookup requires secret token | Forms handle `catch (err)` cleanly; bilingual EN/UR | All 8 sub-pages (`home`, `report`, `alerts`, `spotted`, `status`, `partner`, `impact`, `privacy`) render properly via `activePage` prop. Human review notices are visible in report & privacy sections. Zero `window.alert/confirm/open`. |
| `ResponderPortalView.tsx` (2,512 lines) | `cases` (Case intelligence) | Restricted to `responder`, `supervisor`, `admin` | Auth gate, skeleton/empty states, `ApiError` toast notifications | **Minor wording issue (line 1470):** Heading reads `"Uncertainty confidence matrix"` even though cells are plain counts (`Verified`, `Unreviewed`, `Contradicted`, `Unknowns`). Should be renamed to `"Evidence verification matrix"` to avoid implying invented confidence scores. |
| `SupervisorPortalView.tsx` (1,114 lines) | `approvals`, `institutions`, `volunteers`, `agents`, `audit`, `users` | Restricted to `supervisor`, `admin` (user role changes admin-only) | Empty states, search/filters, confirm dialog on suspension, CSV export | Clean two-person approval slots, aggregate-only city alert counts (no PII), AI runs telemetry & retry button, `fallbackEnabled` explicitly reported. Volunteers tab hidden from non-supervisors in sidebar. |
| `PartnerPortalView.tsx` (388 lines) | `partner` | Restricted to `partner_user`; referral form locked until `organizationStatus === 'verified'` | Clear verification checklist, search/status filter, empty state, detail drawer | Strictly scoped to partner's own organization referrals. Authorized photo fetched with Bearer header & revoked on unmount. |
| `DirectoryView.tsx` (441 lines) | `directory` | Public read; add center `responder+`; delete custom center `supervisor+` | Skeleton grid, empty filter reset button, clipboard copy feedback | Uses the 19-entry verified Pakistan emergency directory; zero mock data. Clean `tel:`, WhatsApp, and Maps links. |
| `AnalyticsDashboardView.tsx` (593 lines) | `analytics` | Restricted to `responder`, `supervisor`, `admin` | Empty operational banner, KPI strip, hotspot map empty overlay, CSV export, print brief | Uses real SQLite aggregates for 14-day trends, uncertainty breakdown, hotspot Leaflet map, and SLA reminders. |
| `WorkspaceViews.tsx` (773 lines) | `intake`, `referrals`, `tasks` | Restricted to `responder`, `supervisor`, `admin` | Shared `AuthGate`, skeletons, empty states, `CASE_ALREADY_EXISTS` safe redirect | Promote report, cross-case referral review, and drag-and-drop Kanban tasks work cleanly with `ApiError` feedback. |

---

## 4. AI Transparency & Explainability Audit (Key Components)

| Component | Issue Found | Severity | Planned Minimal Fix |
|---|---|---|---|
| `src/components/AgentStudioPanel.tsx:326` | Displays `'Live provider ready'` whenever `catalog.some(m => m.configured)` is true — misleading when `GEMINI_API_KEY` is present on the server but Google returns HTTP `403` billing required. | **Medium** | Change copy to `'API key configured (live execution depends on provider quota/billing)'` so UI never falsely claims live AI is operational without a passing call. |
| `src/components/PosterGeneratorModal.tsx:885–953` | Receives `usedAi` and `model` from `/api/v1/social/generate-alert`, but **never renders a badge** distinguishing live Gemini output from the deterministic bilingual template fallback. Heading always says `"AI Instagram Caption"`. | **High** | Render a clear source badge once generated (`Gemini AI (<model>)` when `usedAi` is true; `Template fallback (no live AI)` when `usedAi` is false) and keep the human-review reminder visible. |
| `src/components/SightingFinderPanel.tsx:699–706 & 774–784` | Fallback heading says `"Color & Clue Match"` (good), but lacks an explicit deterministic-fallback tag. Match chip displays `{m.score}% match`, which evaluators could mistake for a calibrated AI / facial-ID confidence percentage instead of a heuristic clue/color overlap score. | **Medium** | Add subtle badge `"Deterministic fallback"` when `!photoResult.analysis.usedAi`, change chip label to `{m.score}% clue overlap`, and clarify in the subtitle that it is keyword/color overlap only (not facial recognition). |
| `src/portals/ResponderPortalView.tsx:1470` | Heading `"Uncertainty confidence matrix"` uses `"confidence"` for plain record counts. | **Low** | Rename to `"Evidence verification matrix"`. |

---

## 5. Security & Privacy Spot-Check

- Zero `window.alert()`, `window.confirm()`, or `window.open()` calls in `src/`.
- Auth tokens held strictly in tab memory (no `localStorage` token persistence).
- `scrypt` password hashing compatible bidirectionally across Node and Python.
- `GEMINI_API_KEY` and `DEEPSEEK_API_KEY` stay strictly server-side; `.env.example` contains only placeholder values.
- Two-person approval enforced server-side against duplicate approver decisions.
- Partner isolation enforced server-side (`partner_user` sees only own organization's referrals).
- Social alert captions strip phone numbers; minor identities stay protected in public views.
- Audit log entries redact sensitive fields.
- Optional loopback proxy strictly validates `http:` + `127.0.0.1` / `localhost`.

---

## 6. Planned Minimal Phase 4 Changes

1. Add `tests/test_phase4_persistence.py` — isolated cross-process & cross-restart SQLite persistence test (FastAPI write → kill → fresh Node read/login → fresh FastAPI read + FK enforcement + transaction rollback).
2. Apply the 4 minimal AI transparency / wording fixes above (`AgentStudioPanel.tsx`, `PosterGeneratorModal.tsx`, `SightingFinderPanel.tsx`, `ResponderPortalView.tsx`).
3. Add `scripts/reset-demo.ts` — explicit `--confirm-reset` CLI utility deleting ONLY synthetic `demo-*` / `is_synthetic = 1` rows created by `scripts/seed-demo.ts` (never touches real records).
4. Run full verification: all pytest suites (Phases 0–4), `test_python_khoj.py`, `npm test`, `npm run lint`, `npm run build`, and read-only `scripts/phase0_db_check.py`.
5. Deliver `MIGRATION_PHASE4_REPORT.md`, `KHOJ_DEMO_GUIDE.md`, and updated `KHOJ_VIVA_NOTES.md`.
