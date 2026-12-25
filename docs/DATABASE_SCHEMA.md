# Database Schema (`docs/DATABASE_SCHEMA.md`)

Engine: SQLite (`node:sqlite` `DatabaseSync`), `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `busy_timeout = 5000`.
Migrations tracked in `schema_migrations` (`1: initial_khoj_schema`, `2: ...`, `3: instant_reporter_contact_and_sightings`).

## Tables
| Table | Purpose | Key Constraints |
|---|---|---|
| `profiles` | Users & roles | `role IN ('public_user','responder','supervisor','admin','partner_user')`, `email UNIQUE`, `password_hash` nullable for passwordless demo rows |
| `sessions` | Revocable auth sessions | `token_hash` (SHA-256) `UNIQUE`, FK `user_id` |
| `organizations` | Partner institutions | `verification_status IN ('pending','verified','rejected','suspended')` |
| `organization_members` | User-to-org links | FK `organization_id`, `user_id` |
| `reports` | Public intake reports | `public_reference UNIQUE`, `public_token_hash` (SHA-256), unknowns JSON, `contact_phone`, `contact_methods_json`, `direct_contact_consent`, `contact_consent_at`, `contact_revoked_at` |
| `cases` | Operational missing-person cases | `case_reference UNIQUE`, controlled status CHECK |
| `evidence` | Submitted/collected records | `location_label`, `verification_status`, optional contradiction/duplicate links |
| `attachments` | Private uploaded files metadata | UUID-named disk path inside `PRIVATE_STORAGE_DIR`, verified MIME |
| `referrals` | Partner institutional referrals | Scoped by `organization_id`, FK to case/org |
| `verification_tasks` | Actionable review tasks | Priority, role, approval level, status |
| `approval_requests` | Sensitive action gates | `required_approvals`, requester ID (`requested_by`) |
| `approval_decisions` | Individual supervisor signatures | `UNIQUE(approval_request_id, approver_id)` prevents duplicate sign |
| `agent_runs` | Execution trace for AI workflow | Provider, model, trigger, `workflow_status`, error code/summary |
| `agent_assessments` | Structured advisory outputs | `output_json` separated from facts, FK `agent_run_id` |
| `case_events` | Immutable case timeline | Chronological actor/event log |
| `audit_logs` | Security & governance trail | Actor, role, action, outcome (`allowed`/`denied`/`failed`), `request_id` |
| `notifications` | User alerts | Scoped to recipient user, read flag |
| `sightings` | Public finder sightings & contact events | FK `case_id`, `report_id`; `verification_status` (`unverified`), SHA-256 `contact_token_hash`, `whatsapp_initiated_at`, `call_initiated_at`; indexed by `case_id` and `report_id` |
