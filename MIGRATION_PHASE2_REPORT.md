# KHOJ — Phase 2 Migration Report: AI Agents, Media AI & Realtime SSE

**Status:** Complete (Phase 3 has **NOT** been started)  
**FastAPI Version:** `0.3.0-phase2` (port `8010`)  
**Existing Node/Express Backend:** Preserved and operational (port `3000`)  
**Database:** `data/khoj.sqlite` (27 tables, 12 migrations, WAL mode — untouched and empty except `schema_migrations: 12`)

---

## 1. Summary of Migrated Features (Phase 2)

| Area | File(s) | Status |
|---|---|---|
| Provider Abstraction (`google-genai` `interactions.create` + optional DeepSeek `httpx`) | `agents/providers.py` | Migrated & offline-tested |
| 15-minute Billing/403 Cooldown (never retries 403/401/billing/quota) | `agents/providers.py`, `python_backend/media_ai.py` | Migrated & offline-tested |
| All 6 AI Agents (Roman Urdu viva-friendly comments, human-review enforced) | `agents/intake_agent.py`, `evidence_agent.py`, `consensus_agent.py`, `planning_agent.py`, `attachment_agent.py`, `copilot_agent.py` | Migrated & offline-tested |
| Schema & Forced Human Review Validation | `agents/schemas.py` (`validate_intake_output`, `validate_evidence_output`, `validate_attachment_output`, `validate_copilot_output`, `validate_planning_output`) | Migrated & offline-tested |
| Sequential Multi-Agent Orchestrator | `agents/orchestrator.py` (atomic DB save, deterministic duplicate engine integration, reference stripping, traversal guard, SSE progress events) | Migrated & offline-tested |
| Media AI — Photo-Search AI (non-biometric cues + bilingual match + minor privacy) | `python_backend/media_ai.py` (`POST /api/v1/public/cases/photo-search`) | Migrated & offline-tested |
| Media AI — Text-to-Speech (Gemini neural WAV + chunked MP3 fallback + cache) | `python_backend/media_ai.py` (`POST /api/v1/voice/tts`) | Migrated & offline-tested |
| Media AI — Speech Transcription | `python_backend/media_ai.py` (`POST /api/v1/voice/transcribe`) | Migrated & offline-tested |
| Media AI — Voice Chat (bilingual concise helper, markdown stripped) | `python_backend/media_ai.py` (`POST /api/v1/voice/chat`) | Migrated & offline-tested |
| Media AI — Social Alert Generation (phone stripped + bilingual fallback) | `python_backend/media_ai.py` (`POST /api/v1/social/generate-alert`) | Migrated & offline-tested + live fallback verified |
| SSE Realtime Broker & FastAPI Stream | `python_backend/realtime.py` (`GET /api/v1/events`, role/org isolated, heartbeat, disconnect cleanup) | Migrated & offline-tested + live 401 auth check |
| FastAPI Phase 2 Router (13 endpoints mounted on `python_backend/main.py`) | `python_backend/ai_routes.py` | Migrated & verified |

### Endpoints Mounted in Phase 2 (`python_backend/ai_routes.py`)
- `GET /api/v1/events` (SSE `StreamingResponse`, Bearer auth required)
- `GET /api/v1/ai/models` (model catalog without exposing API keys)
- `POST /api/v1/cases/{case_id}/agent-runs`
- `GET /api/v1/cases/{case_id}/agent-runs`
- `GET /api/v1/agent-runs/{run_id}`
- `POST /api/v1/agent-runs/{run_id}/retry`
- `POST /api/v1/agent-assessments/{assessment_id}/review`
- `POST /api/v1/cases/{case_id}/agent-ask`
- `POST /api/v1/public/cases/photo-search`
- `POST /api/v1/voice/tts`
- `POST /api/v1/voice/transcribe`
- `POST /api/v1/voice/chat`
- `POST /api/v1/social/generate-alert`

### Features Still Dependent on Node.js (`server.ts` / `server/api.ts`)
- All remaining non-AI REST routes (~85 endpoints: auth/registration HTTP handlers, public report submission/lookup, cases CRUD, evidence CRUD, attachment upload/download, sightings, referrals, partner org management, verification tasks, two-person approvals, announcements, directory HTTP route, admin/audit routes).
- React frontend API base URL cutover (frontend `src/*` was intentionally untouched).
- Legacy Node-to-Python CLI bridge (`agents/bridge_cli.py`, `python_backend/service_cli.py`) preserved intact for backward compatibility.

---

## 2. Viva-Friendly Explanation of All Six AI Agents

> **Important Note for BS AI Viva:** KHOJ does **not** train custom machine-learning/deep-learning models from scratch. It combines **pre-trained Large Language Models (LLMs)** via API with **deterministic rule-based Python logic** (exact/fuzzy duplicate matching, bilingual English–Roman Urdu synonyms, schema validation, reference verification, and privacy redaction).

| # | Agent | Purpose | Input | Output | Safety Rule | Verification Status |
|---|---|---|---|---|---|---|
| 1 | **Intake Agent** (`agents/intake_agent.py`) | Turns raw messy missing-person report text into structured fields and flags missing details or ambiguities. | Minimized authorized case JSON (`case_id`, description, area, age, unknowns). | Structured `extracted_fields`, `missing_fields`, `ambiguities`, `source_references`, `limitations`. | `validate_intake_output` **forces** `requires_human_review = True` on every extracted field. | Verified offline with mock provider |
| 2 | **Evidence Intelligence Agent** (`agents/evidence_agent.py`) | Finds possible conflicts, timestamp gaps, missing source details, and potential duplicate/cross-match cases. | Minimized case JSON **plus** rule-based `deterministic_matches` from `find_duplicate_matches()`. | `potential_duplicates`, `potential_contradictions`, `missing_information`, `verification_questions`. | Always labels matches as **potential (NOT verified)** and appends top 3 deterministic matches if omitted by the LLM. | Verified offline with mock provider |
| 3 | **Consensus Cross-Check Agent** (`agents/consensus_agent.py`) | Gives an independent second opinion using a secondary provider or alternate Gemini model and compares issue types. | Minimized case JSON + primary Evidence Agent result. | `sharedIssueTypes`, `divergentIssueTypes`, `agreementNote`, `isFactualProof: False`, `requiresHumanReview: True`. | Explicitly states **consensus is NOT factual proof**; disagreements are forwarded into Planning's `unresolved_questions`. | Verified offline with mock provider |
| 4 | **Planning Agent** (`agents/planning_agent.py`) | Suggests prioritized human verification tasks (e.g., check CCTV, confirm timestamp) with completion criteria. | Minimized case JSON + Evidence Intelligence output. | `recommended_tasks`, `unresolved_questions`, `limitations`. | Orchestrator strips any hallucinated/unauthorized `supporting_evidence_ids`; tasks are never auto-executed. | Verified offline with mock provider |
| 5 | **Multimodal Attachment Inspector** (`agents/attachment_agent.py`) | Inspects uploaded images, PDFs, or text files for observable cues and readable snippets. | Base64 attachment bytes (`image/*`, `application/pdf`, `text/plain`) + evidence title/description. | `observed_details`, `extracted_text_snippets`, `uncertainties`, `verification_questions`, `limitations`. | Confines disk reads strictly inside `private_storage_dir` (blocks `../` traversal). DeepSeek rejects binary attachments. | Verified offline with mock provider |
| 6 | **Grounded Case Copilot** (`agents/copilot_agent.py`) | Answers responder questions strictly from authorized case records with inline record citations. | Authorized minimized case JSON, question, last 6 turns of history, `allowed_record_ids`. | `answer`, `cited_record_ids`, `explicit_unknowns`, `suggested_next_checks`, `uncertainty_note`. | Role + case ownership enforced (`403` for wrong responder/public/partner); strips hallucinated/foreign IDs from `cited_record_ids` and records a warning. | Verified offline with mock provider |

### Simple Sequential Workflow (`agents/orchestrator.py`)
`load_context` (+ deterministic duplicate matching) → `intake_agent` → `evidence_agent` → `consensus_cross_check` (optional) → `planning_agent` → `validate_references` (deterministic ID stripping + divergence warning) → **atomic SQLite transaction** (`agent_assessments`, `agent_runs`, `case_events`, redacted `audit_logs`) → SSE progress events. If any step fails, **zero fabricated assessments** are written and only a clean `failed` run record is saved.

---

## 3. Provider Compatibility & Models Tested

| Provider / Model | Role | Offline Mocked | Live Probe Result |
|---|---|---|---|
| `gemini-helium` | Default agents, photo-search, voice chat, social alert | Tested (passed) | Blocked by `HTTP 403 permission_denied` (billing required on configured project; cooldown prevents retries) |
| `gemini-3.5-flash-lite` | Fast intake / alternate consensus model | Cataloged & routed | Not billed / not verified live (`403` project restriction) |
| `gemini-4-hydrogen` | Deep synthesis model | Cataloged & routed | Not billed / not verified live (`403` project restriction) |
| `gemini-3.8-flash-lite-tts` | Neural Urdu/English TTS (`audio/wav`) | Tested (mocked WAV + cache + fallback MP3) | **Untested live** (project billing blocker) |
| `gemini-3.5-transcribe` | Server-side audio transcription | Tested (mocked success + unconfigured `503` + 403 cooldown `503`) | **Untested live** (project billing blocker) |
| `deepseek-chat` / `deepseek-reasoner` | Optional text-only provider (`httpx`) | Tested (unconfigured `PROVIDER_NOT_CONFIGURED`, binary rejected `MULTIMODAL_UNSUPPORTED`) | **Unconfigured — not tested live** |
| Deterministic fallbacks (bilingual visual cues, social alert templates) | Safe degradation when AI unavailable | Tested (passed) | **Live verified** (`/api/v1/social/generate-alert` returned `200`, `usedAi: false`) |

---

## 4. Bugs Caught & Fixed During Verification

1. **Inverted `in_transaction` commit check (`agents/orchestrator.py` & `python_backend/ai_routes.py`):** Changing `if not conn.in_transaction: conn.commit()` to `if conn.in_transaction: conn.commit()` fixed `sqlite3.OperationalError: cannot start a transaction within a transaction` when callers pass standard Python `sqlite3.connect(...)` connections (such as `tests/test_python_khoj.py`), while remaining a harmless no-op on `isolation_level=None` connections.
2. **Standalone audit persistence:** Added conditional commits after standalone audit writes in `run_case_copilot` and `review_agent_assessment` so records are durably committed on default-mode connections.

---

## 5. Automated Verification Results

| Test Suite | Command | Result | Duration |
|---|---|---|---|
| Phase 0 + Phase 1 + Phase 2 Pytest | `PYTHONPATH=. .venv/bin/pytest tests/test_phase0_fastapi.py tests/test_phase1_foundation.py tests/test_phase2_ai_media.py -v` | **34 / 34 passed** | `5.64s` |
| Existing Python Unittest Suite | `PYTHONPATH=. .venv/bin/python -m unittest tests/test_python_khoj.py -v` | **6 / 6 passed** | `0.38s` |
| Existing Node/TS Test Suite | `npm test` (`tests/khoj.test.ts`) | **20 / 20 passed** | `2.37s` |
| Read-Only SQLite Integrity Check | `PYTHONPATH=. .venv/bin/python scripts/phase0_db_check.py` | `ok: true`, `write_blocked: true`, 27 tables, 12 migrations, `schema_migrations: 12` | `<1s` |

### Live Smoke Checks
- **FastAPI (`127.0.0.1:8010`, started & cleanly stopped in-script):**
  - `GET /health` → `HTTP 200` (`version: 0.3.0-phase2`, `table_count: 27`, `foreign_keys_enabled: true`)
  - `GET /api/v1/ai/models` → `HTTP 200` (`5` models)
  - `GET /api/v1/events` (no bearer token) → `HTTP 401`
  - `POST /api/v1/social/generate-alert` → `HTTP 200` (`city: Lahore`, `usedAi: false` deterministic bilingual fallback)
- **Existing Node/Express (`127.0.0.1:3000`):**
  - `GET /api/v1/health` → `HTTP 200`

---

## 6. Known Limitations

- **Gemini Billing Restriction:** The configured Gemini project returns `HTTP 403 permission_denied` without billing enabled. Real LLM generation, vision photo-search, neural TTS, and audio transcription cannot pass live until billing is enabled on that Google Cloud project (or a valid billed key is provided).
- **In-Process Single-Worker State:** The SSE broker (`BROKER`), provider billing cooldown timers, TTS cache (`max 160`), and fixed-window rate limiter live in process memory (suitable for a single-process local university demo, not multi-worker horizontal scaling).
- **Voice Chat Cooldown:** `run_voice_chat` immediately returns explicit `503 CHAT_BILLING_REQUIRED` on HTTP 403 without a separate cooldown timer (TTS, transcribe, and photo-search each enforce a 15-minute cooldown).
- **Database Empty:** `data/khoj.sqlite` contains schema migrations only (`12` rows in `schema_migrations`); live tests run against isolated temporary SQLite databases.
- **No Trained ML Models:** Matching uses deterministic weighted rules and bilingual synonym dictionaries; semantic reasoning uses external LLM APIs.
- **Port `8010` vs `8000`:** Container port `8000` is reserved by the platform environment; FastAPI defaults to `8010`.

---

## 7. Recommended Phase 3 Sequence (Not Started)

1. **Auth & Public Intake Routes:** `/auth/*`, `/public/reports`, `/public/cases/*`, `/directory`.
2. **Core Case, Evidence & Task Management:** Cases CRUD, lifecycle transitions, evidence CRUD, verification tasks, sightings, duplicate check endpoints.
3. **Private Attachments, Partner Referrals & Two-Person Approvals:** Multipart upload/download confined to `storage/private/`, organization verification, referral workflow, separation-of-duties approval endpoints, announcements.
4. **Admin, Audit & SLA Endpoints:** User/role management, audit log queries, playbook/SLA routes.
5. **Dual-Run Parity Verification & Optional Frontend Cutover:** Side-by-side contract test against Node `tests/khoj.test.ts` scenarios before switching Vite proxy/base URL.
