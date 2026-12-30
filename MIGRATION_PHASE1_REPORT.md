# KHOJ — Phase 1: Database, Configuration & Authentication Foundation Report

**Date:** 2026-12-29  
**Phase Status:** Phase 1 complete and verified through automated tests. **Phase 2 has NOT been started.**  
**Existing Runtime Impact:** Express backend (`port 3000`), React frontend, legacy Python modules, existing tests, and `data/khoj.sqlite` remain completely intact and operational.

---

## 1. Pre-Modification Database Backup

Created before any database-layer code changes using SQLite's online backup API (`sqlite3.Connection.backup`) from a read-only source connection:

| Property | Value |
| :--- | :--- |
| Backup Path | `data/backups/khoj_pre_phase1_20261230T062645Z.sqlite` (ignored via `.gitignore` `data/` rule) |
| Size | `397,312` bytes |
| `PRAGMA integrity_check` | `ok` |
| Table Count | `27` |
| Migrations | `[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]` |
| Non-empty Tables | `{"schema_migrations": 12}` |

`data/khoj.sqlite` was never migrated, written to, reset, or altered during Phase 1.

---

## 2. Files Created

| Path | Purpose |
| :--- | :--- |
| `python_backend/envelopes.py` | Reusable `ApiError`, `{ data, meta: { request_id } }` / `{ error: { code, message, details }, meta: { request_id } }` builders, and global FastAPI exception handlers |
| `python_backend/dependencies.py` | Reusable FastAPI dependencies: `get_request_id`, `get_db_dep`, `extract_bearer_token`, `require_auth`, `require_roles`, `require_verified_partner`, `assert_case_access`, `assert_referral_access` |
| `scripts/phase1_schema_compare.py` | Strictly read-only schema parity comparison utility comparing Python's migrated in-memory schema against existing `data/khoj.sqlite` |
| `tests/test_phase1_foundation.py` | 9 automated parity tests using isolated in-memory/temp DBs (and real Node cross-runtime checks) |
| `MIGRATION_PHASE1_REPORT.md` | This Phase 1 report |

---

## 3. Files Modified

| Path | Summary of Changes |
| :--- | :--- |
| `python_backend/config.py` | Centralized config matching `server/config.ts`: `AI_PROVIDER`, `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_FALLBACK_*`, `GEMINI_API_KEY` (rejects placeholder `MY_GEMINI_API_KEY`), `GEMINI_MODEL`, `DEEPSEEK_*`, `DATABASE_PATH`, `PRIVATE_STORAGE_DIR`, `SESSION_SECRET` (CSPRNG fallback, no hardcoded secrets), `SESSION_TTL_HOURS` (`24`), `CORS_ORIGINS`, `PYTHON_PORT` (`8010` default matching Phase 0 container discovery), `validate_config()`, and secret-free `safe_summary()` |
| `python_backend/db.py` | Ported all **12 versioned migrations verbatim** from `server/db.ts` (27 tables, all CHECK/UNIQUE/FK constraints & indexes). Uses `isolation_level=None` for exact `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` semantics, sets and verifies `PRAGMA foreign_keys = ON` on every fresh connection, sets `PRAGMA busy_timeout = 5000` and `PRAGMA journal_mode = WAL`, adds `open_connection(..., read_only=...)`, `db_context()`, and keeps `ensure_core_schema()` as a backward-compatible alias |
| `python_backend/auth.py` | Exact Node-compatible `scrypt` (`n=16384, r=8, p=1, dklen=64, maxmem=64MB`, `${salt}:${hex}`, `hmac.compare_digest`), SHA-256 session storage, configurable TTL, expired session cleanup, atomic `register_user()` preserving first-user `admin` bootstrap, `authenticate_user()`, deny-by-default `can_access_case()`, `can_access_referral()`, `is_verified_partner()`, atomic two-person `record_approval_decision()`, recursive sensitive-field redaction in `write_audit()`, and bounded thread-safe `FixedWindowRateLimiter` |
| `python_backend/directory.py` | Restored exact 19-entry parity with `server/directory.ts` (added `lhr-services`, `isb-polyclinic`, `rwp-holy`, and `address` on all 19 records) |
| `python_backend/main.py` | Updated to reuse `CONFIG`, `validate_config`, `open_connection(..., read_only=True)`, and `envelopes.py`; `/health` now also reports `foreign_keys_enabled: true`. No additional routes migrated |

No Express (`server.ts`, `server/*`), React (`src/*`), AI agent (`agents/*`), or existing test files were modified.

---

## 4. Database Schema Comparison

Command: `PYTHONPATH=. .venv/bin/python scripts/phase1_schema_compare.py` (exit `0`)

| Check | Result |
| :--- | :--- |
| Mode | `read_only_existing_vs_memory_python` |
| Exact Match | **`true`** |
| Existing Table Count | `27` |
| Python Migrated Table Count | `27` |
| Missing Tables | `[]` |
| Extra Tables | `[]` |
| Column Diffs (name, type, notnull, default, pk) | `{}` |
| Foreign Key Diffs (table, from, to, on_delete) | `{}` |
| Index Diffs (name, unique, columns) | `{}` |
| Migrations Match (`1`..`12`, versions & names) | **`true`** |
| Existing Non-Empty Tables (unchanged) | `{"schema_migrations": 12}` |

No new migrations were needed because the existing 12 migrations map 1:1 to SQLite in Python.

---

## 5. Authentication Compatibility Results

- **Password Hashing:** `scrypt` (`n=16384`, `r=8`, `p=1`, `dklen=64`, 16-byte random hex salt, `${salt}:${hex}`, timing-safe `hmac.compare_digest`).
- **Node → Python Verification:** Live `node --import tsx` generated hash via `server/auth.ts:hashPassword()` verified `True` for the matching password and `False` for an incorrect password in Python `verify_password()`.
- **Python → Node Verification:** Python `hash_password()` output verified `[true, false]` in Node `server/auth.ts:verifyPassword()`.
- **Sessions:** 32-byte random base64url token; only `SHA-256(token)` is persisted in `sessions.token_hash`; raw tokens are never stored; default expiry `24h` (`SESSION_TTL_HOURS`); expired tokens return `None` and are deleted automatically; suspended accounts rejected.
- **First-User Bootstrap:** Atomic `BEGIN IMMEDIATE` transaction in `register_user()` ensures only the very first account receives `admin` when `COUNT(role='admin') == 0`; subsequent accounts receive `public_user`.

---

## 6. Authorization & Two-Person Approval Test Results

All tested via FastAPI `TestClient` and isolated in-memory SQLite (`tests/test_phase1_foundation.py`):

| Scenario | Verified Result |
| :--- | :--- |
| Unauthenticated / suspended bearer token | `401 UNAUTHENTICATED` / `401 SESSION_INVALID` |
| Role enforcement (`public_user`, `responder`, `supervisor`, `admin`, `partner_user`) | All 5 roles enforced deny-by-default; disallowed calls return `403 FORBIDDEN` and write `denied` audit logs |
| Unverified partner lock (`organization_status != 'verified'`) | `403 PARTNER_UNVERIFIED` via `require_verified_partner` |
| Case-level access (`assert_case_access`) | `supervisor`/`admin` allowed on all cases; `responder` allowed on assigned + `submitted`/`under_review` only, denied (`403`) on other responders' `active` cases; `public_user`/`partner_user` denied |
| Partner org isolation (`assert_referral_access`) | Verified partner allowed own-org referral (`200`), denied cross-org referral (`403`) with audit log |
| Two-person approval (`record_approval_decision`) | Responder denied (`403`); requester self-approval blocked (`403 SELF_APPROVAL_BLOCKED`); 1st distinct supervisor keeps `pending` (`1/2`); duplicate approver blocked (`409 DUPLICATE_APPROVER`); 2nd distinct approver transitions to `approved` (`2/2`) |

---

## 7. Security Findings & Safeguards

- **Verified Safeguards:**
  - Parameterized SQL queries across all database, auth, RBAC, approval, and audit operations.
  - `PRAGMA foreign_keys = ON` verified programmatically on every fresh SQLite connection (closed immediately if verification fails).
  - Secret-free `CONFIG.safe_summary()` and `/health` output; `MY_GEMINI_API_KEY` placeholder explicitly ignored.
  - Recursive audit redaction strips `password`, `token`, `secret`, `api_key`, `authorization`, `cookie`, `cnic`, `salt`, `session` keys as well as `Bearer ...` and `AIza...`/`sk-...` patterns in strings.
  - Production config validation rejects wildcard `*` `CORS_ORIGINS` and ephemeral `SESSION_SECRET`.
- **Rate Limiter Assessment (`server/auth.ts:331` vs `python_backend/auth.py`):**
  - Node's `createRateLimiter` uses an **unbounded in-memory `Map`** keyed by `${req.path}:${req.ip}` with fixed windows — it resets on restart, cannot coordinate across multiple worker processes, and can grow unboundedly under many distinct IPs/paths.
  - In Python, `FixedWindowRateLimiter` uses a thread lock and adds a `max_keys=10000` eviction cap to prevent unbounded memory growth for single-process local development. **For multi-worker/production deployment, replace with a shared store (e.g. Redis or SQLite-backed sliding window) and respect reverse-proxy forwarded IP headers carefully.**

---

## 8. Directory Parity Results

Test `test_directory_exact_parity_with_node_source` loaded `OFFICIAL_EMERGENCY_CENTERS` directly from `server/directory.ts` via Node and asserted exact deep equality with `python_backend/directory.py`:

- Node count: **`19`**
- Python count: **`19`**
- Restored missing centers: `lhr-services`, `isb-polyclinic`, `rwp-holy`
- Restored missing field on all records: `address`
- Deep equality (`OFFICIAL_EMERGENCY_CENTERS == node_centers`): **PASS**

---

## 9. Automated Test Results

| Suite | Command | Result | Duration |
| :--- | :--- | :---: | :---: |
| Phase 0 + Phase 1 pytest | `PYTHONPATH=. .venv/bin/pytest tests/test_phase0_fastapi.py tests/test_phase1_foundation.py -v` | **15 passed, 0 failed** | 2.94 s |
| Existing Python unittest | `PYTHONPATH=. .venv/bin/python -m unittest tests/test_python_khoj.py -v` | **6 passed, 0 failed** | 0.35 s |
| Existing Node tests | `npm test` | **20 passed, 0 failed** | 2.21 s |
| Live FastAPI `/health` (`127.0.0.1:8010`) | Ephemeral Uvicorn + `urllib` | **HTTP 200** (`version: 0.2.0-phase1`, `table_count: 27`, `journal_mode: wal`, `foreign_keys_enabled: true`) | < 2 s |
| Live Node `/api/v1/health` (`127.0.0.1:3000`) | `GET /api/v1/health` | **HTTP 200** | < 1 s |
| Read-only DB check (`data/khoj.sqlite`) | `PYTHONPATH=. .venv/bin/python scripts/phase0_db_check.py` | **OK — untouched** (`schema_migrations: 12`, all 26 data tables empty) | < 1 s |

---

## 10. Unresolved Blockers

1. **Gemini Project Billing (`403 permission_denied`)** — carried over from Phase 0; live Gemini inference requires billing enabled on the configured API key/project.
2. **Audio / TTS / Transcription Untested** — carried over from Phase 0; deferred to Phase 2/AI migration.
3. **DeepSeek Unconfigured** — `DEEPSEEK_API_KEY` not set; deferred until key is supplied.
4. **Container Port `8000` Collision** — resolved for Python dev via default `PYTHON_PORT=8010`; production cutover still requires routing `/api/v1/*` and built frontend behind port `3000`.
5. **Single-Process Rate Limiter** — safe for local dev with bounded eviction; needs shared storage before multi-worker production scale.
6. **Frontend Envelope Contract Compatibility** — existing React `src/lib/api.ts` expects `{ data, meta }` on most `/api/v1/*` routes (`apiFetch` unwraps `json.data`); exact per-route payload shape parity must be verified route-by-route during API migration.
7. **No Git Repository** — local workspace still lacks Git history; consider initializing Git before large Phase 2 route migrations.

---

## 11. Recommended Phase 2 Sequence

*(Do NOT begin until explicitly approved.)*

1. **Core Auth, Health & Directory FastAPI Routes:** Mount `/api/v1/health`, `/api/v1/auth/*` (`demo-accounts`, `login`, `register`, `logout`, `me`), and `/api/v1/directory` matching exact frontend payload shapes and rate-limiting rules.
2. **Public Reporting & Case Lifecycle Routes:** Migrate public reports, duplicate checks, status lookup, sighting reports, and authorized case CRUD with strict `assert_case_access` and partner isolation.
3. **Evidence Upload, Security Fix & SSE:** Implement `POST /cases/:caseId/evidence` (`python-multipart`, validating file MIME/size **before** DB insert to fix the existing Node ordering bug) and Bearer-header SSE on `GET /api/v1/events`.
4. **Approvals, Referrals, Admin & Community Routes:** Migrate referrals, two-person approval endpoints (reusing `record_approval_decision`), playbook/zones/volunteers/alerts, and announcements.
5. **AI Agent Runtime Upgrade (After Billing Unblocked):** Refactor `agents/providers.py` to `google-genai` `interactions.create` with `thinking_level`, force `requires_human_review = True`, add orchestrator SSE progress events, and verify live text, structured JSON, and audio/TTS/STT spikes.
