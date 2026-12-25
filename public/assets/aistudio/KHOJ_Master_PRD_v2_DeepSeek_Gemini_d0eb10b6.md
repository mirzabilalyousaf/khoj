# KHOJ — Master Product Requirements & Engineering Specification

**Version:** 2.0  
**Team:** Prompt Pilots  
**Lead:** Mirza Muhammad Bilal Yousaf  
**Members:** Muhammad Rohan Ashraf, Muhammad Mustafa Khan  
**Product:** Uncertainty-Aware Agentic AI Intelligence and Coordination System  
**Primary AI providers:** DeepSeek API and Google Gemini API

---

# 0. Mandatory Instructions to the Development Agent

Act as the senior software architect and full-stack/AI/security engineer responsible for delivering KHOJ. This document is the authoritative specification.

Do not merely produce a plan, mockup or code snippets. Inspect the repository, preserve useful existing work, implement the application, run it, test it, fix integration issues and document how to reproduce it.

Rules:
1. Inspect the repository before creating or changing files.
2. Build one integrated application, not disconnected dashboards.
3. Use real API calls and database persistence for implemented features.
4. Do not use hard-coded frontend data as the application's real data source. Synthetic seed data is permitted only through an explicit seed script and must be labelled.
5. Do not claim a feature works until its UI, API, persistence, permissions and error states have been tested.
6. Keep the app runnable throughout development.
7. No fake buttons, fake charts, fake approvals or simulated AI success.
8. Do not invent government integrations, institutional authorization, recovery statistics or model accuracy.
9. Never expose secrets, private case data or unrestricted database access to the browser or an AI agent.
10. Choose the simplest robust solution. Do not add microservices or unnecessary packages.
11. If a credential is unavailable, implement the integration and report the missing configuration clearly. Never pretend a live call succeeded.
12. Do not interrupt implementation for minor design decisions. Follow this specification.
13. At completion, provide setup commands, required environment variables, implemented features, tests run, known limitations and deployment instructions.

A feature is complete only when it has a working UI, validated API, server-side authorization, persistence where needed, error/loading states, appropriate tests and no exposed secrets.

# 1. Product Vision

KHOJ is a human-supervised, uncertainty-aware Agentic AI decision-support and coordination platform. It helps authorized responders organize missing-person case information, examine evidence provenance, identify incomplete or contradictory information, prioritize verification tasks and coordinate approved follow-up actions.

KHOJ is a **complementary intelligence and coordination layer**, not a replacement for police, government reporting services, child-protection authorities, Mera Pyara, ZARRA or other public-safety systems.

**Product promise:** Turn fragmented case information into explainable, prioritized and accountable response decisions.

KHOJ helps answer:
- What information is available?
- Which information is verified, unverified, incomplete, duplicated or contradictory?
- What requires human verification?
- Which task should be considered first, and why?
- What is the next authorized action?
- What changed after new information arrived?

KHOJ does not establish identity or location, determine guilt, guarantee recovery or replace professional judgement.

# 2. Goals and Non-Goals

## Goals
- Four role-specific portals in one application.
- Public/family report intake and secure status.
- Responder case, evidence, task and timeline management.
- Verified institutional partner referrals.
- Multi-agent analysis using DeepSeek or Gemini.
- Potential duplicate, contradiction and missing-information detection.
- Explainable verification recommendations.
- Human approval for consequential actions.
- Two-person approval for designated high-impact actions.
- Auditable activity history.
- Relevant live updates.
- Polished, accessible, responsive interface.
- Reproducible setup and deployment.

## Explicit non-goals for this release
- Live government database integrations.
- Direct Mera Pyara or ZARRA integration.
- Live CCTV access, scraping or facial recognition.
- Automatic identification or tracking of private individuals.
- Autonomous contact with police, hospitals, families or third parties.
- Public search of all missing-person records.
- Predictive claims about where a person will be found.
- DNA/biometric matching.
- Production emergency dispatch.
- Unverified statistics or claims of real-world recovery.

Demonstrate using synthetic or properly authorized anonymized records.

# 3. Roles and Permissions

Use backend-enforced RBAC and resource-level authorization. Frontend route guards are not security controls.

| Role | Purpose |
|---|---|
| `public_user` | Submit a report and view limited status for their own submission |
| `responder` | Review assigned cases, evidence, referrals and tasks |
| `supervisor` | Oversee cases, approve sensitive actions and verify institutions |
| `admin` | Manage accounts, roles and system configuration |
| `partner_user` | Submit and track referrals belonging to their verified institution |

Permission defaults:
- Public users cannot view internal notes, exact sensitive locations, responder identities, partner submissions or AI assessments.
- Responders access assigned cases or cases explicitly within their authorized scope.
- Supervisors access their authorized oversight scope and approval queue.
- Admin access must still be permission-scoped and audited.
- Partners see only their own institution's referrals and approved status information.
- Deny access by default.
- Check permissions on every protected API request.
- Verify case assignment, organization membership and record ownership on the backend.
- Never trust user IDs, roles, case IDs or organization IDs supplied by the browser.
- Audit sensitive reads and important writes.

# 4. Four Portals

## 4.1 Public / Family Portal

Pages:
1. Public landing page.
2. Missing-person report form.
3. Submission confirmation.
4. Secure report-status page.
5. Additional-information submission.
6. Help, privacy and safety information.

Report fields:
- Reporter name and contact method.
- Relationship to reported person.
- Reported person's name, if known.
- Approximate age or age range.
- Relevant descriptive information.
- Last-known location, with approximate/unknown option.
- Last-known date and time.
- Circumstances and relevant context.
- Optional supporting files.
- Consent/privacy acknowledgement.

Allow unknown values; never force invented details. Preserve original text. Validate lengths, dates, contact format and file types.

On submission:
- Store report as `submitted`.
- Generate a cryptographically random reference token.
- Store a hash of status token where practical.
- Show token once and explain it must be kept private.
- Queue report for authorized review.
- Do not publicly announce the case or expose exact location.

Status page may show only `received`, `under_review`, `additional_information_requested` or `closed`. Require secure verification beyond a guessable reference. Never show internal notes, responder identity, partner referrals, AI analysis or sensitive evidence.

## 4.2 Responder Intelligence Portal

Dashboard shows real permission-filtered counts:
- Assigned cases.
- Cases awaiting review.
- Evidence awaiting review.
- Referrals awaiting review.
- Tasks in progress.
- Pending approvals.

Case list supports search, status/assignment/date filters, sorting and pagination.

Case workspace sections:
1. Overview.
2. Timeline.
3. Evidence.
4. Intelligence assessment.
5. Verification tasks.
6. Partner referrals.
7. Approvals.
8. Audit history (permission-controlled).

Evidence view displays evidence ID, source, submitting actor, observation time, submission time, description, private attachment preview, verification status, reviewer, review time and possible duplicate/contradiction flags.

Clearly distinguish reported information, verified facts and AI-generated suggestions.

## 4.3 Supervisor / Admin Portal

Pages:
- Overview.
- Approval queue.
- Case oversight.
- Partner verification.
- User and role management.
- Agent execution monitoring.
- Audit log viewer.
- System health.

Approval detail must show requested action, related record, requester, reason, evidence references, sensitivity level, required approvals and previous decisions.

For two-person approval:
- Requester and approver must be different users.
- One user cannot fill both approval slots.
- Require a decision reason and timestamp.
- Rejected requests cannot silently become approved.
- A changed request must create a new approval version/request.

Partner verification supports approve, reject, request information and suspend, each with a recorded reason.

## 4.4 Partner / Institution Portal

Pages:
- Organization overview/profile.
- Verification status.
- Submit referral.
- My referrals.
- Referral details.
- Notifications.

Referral fields:
- Related case reference (optional).
- Observation date/time.
- Institution location.
- Relevant description.
- Source/department.
- Authorized contact.
- Supporting documents.
- Explanation of relevance.

Referral statuses:
`submitted`, `under_review`, `more_information_requested`, `accepted_for_verification`, `rejected`, `closed`.

Partners cannot browse all cases, access internal notes, verify their own referral or change case priority. A referral is not a verified fact until reviewed by an authorized responder.

# 5. Core Workflows

## Family report to responder
1. Family submits report.
2. Backend validates and stores original submission.
3. System creates reference and review queue item.
4. Responder reviews report.
5. Responder creates/associates case.
6. Intake Agent extracts structured fields.
7. Extracted fields remain unverified.
8. Responder confirms, edits or rejects extracted values.
9. Timeline records important events.

## Evidence assessment
1. Authorized actor submits evidence.
2. Backend stores metadata and private attachment reference.
3. Evidence is associated with case.
4. Evidence Agent receives minimum permitted context.
5. Agent returns structured findings.
6. Backend validates and stores assessment separately from facts.
7. Responder reviews findings.
8. Review decision is added to timeline and audit log.

## Partner referral
1. Institution applies for registration.
2. Supervisor verifies institution.
3. Authorized partner user signs in.
4. Partner submits referral.
5. Backend verifies membership and permissions.
6. Referral enters responder queue.
7. Evidence Agent can assess completeness and conflicts.
8. Responder reviews.
9. Sensitive updates enter approval workflow.
10. Partner sees only approved status.

## Recommendation to action
1. Planning Agent proposes a task with rationale and source references.
2. Responder accepts, edits or rejects.
3. Sensitive action requires approval.
4. Supervisor/second approver reviews as configured.
5. Only authorized approved action may proceed.
6. Outcome is recorded.
7. New information may trigger reassessment.

# 6. State Models

Backend must validate all transitions.

Case:
`submitted`, `under_review`, `active`, `awaiting_information`, `resolved`, `closed`.

Evidence:
`unreviewed`, `unverified`, `under_verification`, `verified`, `contradicted`, `rejected`.

Task:
`proposed`, `pending_approval`, `approved`, `assigned`, `in_progress`, `completed`, `rejected`, `cancelled`, `blocked`.

Approval:
`pending`, `approved`, `rejected`, `changes_requested`, `expired`, `cancelled`.

Agent run:
`queued`, `running`, `succeeded`, `failed`, `cancelled`, `needs_review`.

Only an authorized human can verify evidence or resolve/close a case. An AI result or completed task cannot automatically resolve a case.

# 7. Agentic AI Architecture

Use LangGraph to orchestrate three specialist agents. Agents analyse and recommend; backend services and authorized humans control consequential state changes.

## 7.1 Intake Agent
Purpose: transform submitted narrative into structured, traceable information.

Tasks:
- Extract explicitly supplied details.
- Normalize dates/times only when unambiguous.
- Identify missing fields and ambiguous phrases.
- Preserve original text.
- Link every extracted field to source text/reference.

Never invent missing values, infer precise locations from vague descriptions or turn assumptions into facts.

## 7.2 Evidence Intelligence Agent
Purpose: identify evidence-quality issues requiring human review.

Tasks:
- Suggest potential duplicates.
- Identify conflicting dates, times and descriptions.
- Detect missing source information.
- Check completeness.
- Compare only relevant authorized records.
- Explain why a human should review an item.

Never delete evidence, accuse a person, declare a witness dishonest or claim an observation is true.

## 7.3 Planning Agent
Purpose: recommend explainable verification tasks.

Tasks:
- Examine authorized case summary and evidence assessments.
- Identify unresolved questions.
- Propose lawful, non-invasive verification tasks.
- Explain relevance and priority.
- Cite supporting evidence IDs.
- State required role/approval.
- Identify missing information.

Never contact people/institutions autonomously, publish alerts, reveal sensitive locations, close cases or execute sensitive actions without approval.

## 7.4 LangGraph workflow

Use typed state and explicit nodes:

`START → Load Authorized Context → Intake (when needed) → Evidence Assessment → Planning → Validate Output → Persist Assessment → Human Review → Approved Task Outcome → Reassessment → END`

Run only relevant agents for each trigger:
- New report: Intake → Evidence → Planning.
- New evidence/referral: Evidence → Planning.
- Task outcome: Planning reassessment; Evidence too if new evidence was added.
- Manual correction: targeted reassessment.

State fields:
`run_id`, `case_id`, `trigger_type`, `actor_id`, `authorized_context`, `report_ids`, `evidence_ids`, `intake_result`, `evidence_result`, `planning_result`, `validation_errors`, `approval_required`, `execution_status`, `created_at`.

Do not put secrets, unrestricted database sessions or full user objects in agent state.

## 7.5 Structured output schemas

Use Pydantic. Reject invalid output.

Intake:
- `summary`
- `extracted_fields[]`
- `missing_fields[]`
- `ambiguities[]`
- `source_references[]`
- `limitations[]`

Each extracted field:
- `field_name`
- `value`
- `source_text`
- `source_reference`
- `extraction_note`
- `requires_human_review`

Evidence:
- `summary`
- `potential_duplicates[]`
- `potential_contradictions[]`
- `missing_information[]`
- `verification_questions[]`
- `limitations[]`

Each issue:
- `related_record_ids[]`
- `issue_type`
- `explanation`
- `supporting_references[]`
- `requires_human_review: true`

Planning:
- `summary`
- `recommended_tasks[]`
- `unresolved_questions[]`
- `limitations[]`

Each task:
- `title`
- `description`
- `priority` (`low`, `normal`, `high`, `urgent`)
- `priority_reason`
- `supporting_evidence_ids[]`
- `required_role`
- `approval_level` (`none`, `supervisor`, `two_person`)
- `completion_criteria`
- `requires_human_review: true`

No free-form model output may be treated as a database mutation command.

# 8. DeepSeek and Gemini API Integration

Both providers are mandatory supported options through one backend provider abstraction. All agents use the abstraction and must not call provider SDKs directly.

## 8.1 Selection
- `AI_PROVIDER=deepseek` or `AI_PROVIDER=gemini`
- `AI_MODEL` may be used as a common override if implemented consistently; otherwise use provider-specific model variables.
- Model identifiers must be configurable, never scattered as hard-coded strings.
- Validate provider configuration at startup.

## 8.2 DeepSeek
Use the current official DeepSeek API documentation and supported endpoint/authentication format. An OpenAI-compatible client may be used only for features DeepSeek currently supports.

Configuration:
- `DEEPSEEK_API_KEY`
- `DEEPSEEK_BASE_URL`
- `DEEPSEEK_MODEL`

Do not assume every OpenAI parameter or feature is supported.

## 8.3 Gemini
Use Google's official Gemini Gen AI SDK and current documented authentication format.

Configuration:
- `GEMINI_API_KEY`
- `GEMINI_MODEL`

Use provider structured-output features where supported, but always validate locally with Pydantic.

## 8.4 Provider interface
Implement:
- `generate_structured_output(...)`
- `health_check()`
- `provider_name`
- `model_name`

Adapters:
- `DeepSeekProvider`
- `GeminiProvider`

Agent code must depend only on this interface.

## 8.5 Fallback policy
Fallback is disabled by default.

Variables:
- `AI_FALLBACK_ENABLED=false`
- `AI_FALLBACK_PROVIDER=`
- `AI_FALLBACK_MODEL=`

Do not silently send case information to a second provider. Fallback requires explicit configuration and authorization. If enabled, record provider, model and fallback reason for each run, validate output identically and never log keys.

## 8.6 Failure handling
Handle missing/invalid keys, rate limits, quota, timeout, network failure, provider outage, invalid JSON, schema mismatch, unsupported model and safety refusal.

Use bounded retries with exponential backoff only for transient failures. Do not retry authentication or quota failures endlessly.

When AI fails:
- Persist run as failed/needs review.
- Show a clear error.
- Preserve case data.
- Allow human/manual workflow to continue.
- Never fabricate a result.

## 8.7 Provider privacy
Use synthetic demo data by default. Do not send real sensitive case data to external LLMs without appropriate authorization, consent/legal basis and data-handling review. Send minimum necessary context; avoid contact details and identity documents.

## 8.8 Model selection
During implementation, check current provider documentation, select currently supported models capable of structured output, document the chosen model and verify each provider with a live smoke test when credentials exist. Model changes must not require rewriting agent business logic.

# 9. Technical Stack and Architecture

Use these defaults unless a genuine blocker exists.

Frontend:
- Next.js App Router.
- TypeScript strict mode.
- Tailwind CSS.
- Accessible component primitives.
- React Hook Form for complex forms.
- Zod for client validation where useful.
- Typed API client.
- Leaflet only for authorized map views.

Backend:
- Python.
- FastAPI.
- Pydantic.
- SQLAlchemy.
- Alembic.
- LangGraph.
- Official Gemini SDK.
- DeepSeek API adapter.
- Pytest and HTTPX.

Data and identity:
- Supabase PostgreSQL.
- Supabase Auth.
- Supabase Storage with private buckets.
- Supabase Realtime only for permission-filtered updates.

Architecture: modular monolith. One frontend, one FastAPI backend, one PostgreSQL database and one agent module. No microservices for this release.

```mermaid
flowchart TD
  U[Public / Family] --> FE[Next.js Application]
  R[Responder] --> FE
  S[Supervisor / Admin] --> FE
  P[Partner] --> FE
  FE --> API[FastAPI]
  API --> AUTH[Auth and RBAC]
  API --> DB[(Supabase PostgreSQL)]
  API --> FS[Private Storage]
  API --> LG[LangGraph Orchestrator]
  LG --> IA[Intake Agent]
  LG --> EA[Evidence Agent]
  LG --> PA[Planning Agent]
  IA --> AD[LLM Provider Adapter]
  EA --> AD
  PA --> AD
  AD --> DS[DeepSeek API]
  AD --> GM[Gemini API]
  API --> AP[Human Approval Service]
  AP --> DB
```

# 10. Repository Structure

Create a clean monorepo; only create folders containing implemented code.

```text
khoj/
├── frontend/
│   ├── public/
│   └── src/
│       ├── app/
│       │   ├── (public)/
│       │   ├── auth/
│       │   ├── family/
│       │   ├── responder/
│       │   ├── supervisor/
│       │   └── partner/
│       ├── components/
│       │   ├── ui/
│       │   ├── layout/
│       │   ├── cases/
│       │   ├── evidence/
│       │   ├── referrals/
│       │   ├── tasks/
│       │   └── approvals/
│       ├── features/
│       ├── hooks/
│       ├── lib/
│       ├── services/
│       ├── types/
│       └── styles/
│   ├── tests/
│   ├── package.json
│   └── .env.example
├── backend/
│   ├── app/
│   │   ├── api/v1/
│   │   ├── core/
│   │   ├── db/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── repositories/
│   │   ├── services/
│   │   ├── permissions/
│   │   ├── agents/
│   │   │   ├── providers/
│   │   │   ├── prompts/
│   │   │   ├── schemas/
│   │   │   ├── nodes/
│   │   │   ├── state.py
│   │   │   └── graph.py
│   │   ├── workflows/
│   │   ├── integrations/
│   │   ├── storage/
│   │   ├── utils/
│   │   └── main.py
│   ├── migrations/
│   ├── tests/
│   ├── requirements.txt
│   └── .env.example
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE_SCHEMA.md
│   ├── API_CONTRACTS.md
│   ├── AGENT_WORKFLOW.md
│   ├── SECURITY.md
│   ├── SETUP.md
│   ├── TESTING.md
│   └── DEPLOYMENT.md
├── scripts/
│   ├── seed_demo_data.py
│   └── health_check.py
├── .gitignore
├── .editorconfig
├── README.md
└── LICENSE
```

Adapt placement to framework conventions if necessary, but preserve boundaries. Do not create empty speculative folders.

# 11. Database Specification

Use PostgreSQL UUID primary keys, foreign keys, constraints, indexes and UTC timestamps. Display dates in the user's local timezone.

Required tables:

**`profiles`**: `id` (auth user ID), `full_name`, `role`, `account_status`, `created_at`, `updated_at`.

**`organizations`**: `id`, `name`, `organization_type`, `contact_email`, `contact_phone`, `address`, `verification_status`, `verification_notes`, `reviewed_by`, `reviewed_at`, timestamps.

**`organization_members`**: `id`, `organization_id`, `user_id`, `membership_role`, `status`, `created_at`. Enforce unique active membership per organization/user.

**`reports`**: `id`, `public_reference`, `public_token_hash`, nullable `submitted_by`, `reporter_name`, `reporter_contact`, `relationship`, `original_content`, `structured_content` JSONB, `status`, timestamps. Never return token hash.

**`cases`**: `id`, unique non-sequential `case_reference`, nullable `report_id`, nullable `person_name`, nullable `approximate_age`, `description`, nullable `last_known_location_text`, nullable restricted latitude/longitude, nullable `last_known_at`, `status`, nullable `assigned_responder_id`, `created_by`, timestamps. Public schemas must never include sensitive coordinates.

**`evidence`**: `id`, `case_id`, `source_type`, nullable `source_user_id`, nullable `source_organization_id`, `description`, nullable `observation_at`, `submitted_at`, `verification_status`, nullable `reviewed_by`, nullable `reviewed_at`, nullable `review_notes`, timestamps.

**`attachments`**: `id`, `case_id`, nullable `evidence_id`, nullable `report_id`, nullable `referral_id`, `storage_path`, `original_filename`, `mime_type`, `size_bytes`, `uploaded_by`, `created_at`. Store private paths, never public URLs.

**`referrals`**: `id`, `organization_id`, `submitted_by`, nullable `case_id`, nullable `related_case_reference`, `description`, nullable `observation_at`, `institution_location`, `status`, nullable reviewer/review fields, timestamps.

**`verification_tasks`**: `id`, `case_id`, `title`, `description`, `priority`, `priority_reason`, supporting evidence references, `required_role`, `approval_level`, `status`, nullable `assigned_to`, `created_by`, nullable completion notes/actor/time, timestamps.

**`approval_requests`**: `id`, `resource_type`, `resource_id`, `requested_action`, `reason`, `required_approvals`, `status`, `requested_by`, timestamps.

**`approval_decisions`**: `id`, `approval_request_id`, `approver_id`, `decision`, `reason`, `decided_at`. Unique `(approval_request_id, approver_id)`. Enforce requester/approver separation in transactional backend logic.

**`agent_runs`**: `id`, `case_id`, `trigger_type`, `provider`, `model`, `workflow_status`, `started_by`, `started_at`, `completed_at`, nullable `error_code`, nullable safe `error_summary`, nullable `result_summary`.

**`agent_assessments`**: `id`, `agent_run_id`, `case_id`, `agent_name`, `schema_version`, `result_json` JSONB, `human_review_status`, nullable reviewer/time, `created_at`.

**`case_events`**: `id`, `case_id`, nullable `actor_id`, `event_type`, `summary`, nullable related resource type/id, `created_at`.

**`audit_logs`**: `id`, nullable `actor_id`, `action`, `resource_type`, `resource_id`, `request_id`, allowlisted `metadata` JSONB, `created_at`.

**`notifications`**: `id`, `recipient_id`, `type`, `title`, `message`, nullable resource type/id, nullable `read_at`, `created_at`.

Database rules:
- Index foreign keys, unique references, common filters and sort timestamps.
- Use transactions for multi-record workflows.
- Use version checks/optimistic concurrency for important concurrent edits.
- Never store passwords or API keys in application tables.
- Avoid logging private narrative or attachment contents.
- Use Alembic migrations for all schema changes.
- Seed only clearly labelled synthetic demo data.

# 12. API Contracts

All application endpoints use `/api/v1`. Use JSON except file upload.

Success:
```json
{"data": {}, "meta": {"request_id": "uuid"}}
```

Error:
```json
{"error": {"code": "VALIDATION_ERROR", "message": "The submitted information is invalid.", "details": {}}, "meta": {"request_id": "uuid"}}
```

Never return stack traces, SQL errors, API keys or private provider details.

Authentication:
- `GET /auth/me`
- `POST /auth/logout`

Public:
- `POST /public/reports`
- `POST /public/reports/{report_id}/updates`
- `POST /public/reports/status`

The status endpoint accepts reference and secure verification material in the request body, not URL query parameters. Return only approved status information.

Cases:
- `GET /cases`
- `POST /cases`
- `GET /cases/{case_id}`
- `PATCH /cases/{case_id}`
- `GET /cases/{case_id}/timeline`

Evidence:
- `POST /cases/{case_id}/evidence`
- `GET /cases/{case_id}/evidence`
- `POST /evidence/{evidence_id}/review`

Referrals:
- `POST /referrals`
- `GET /referrals`
- `GET /referrals/{referral_id}`
- `POST /referrals/{referral_id}/review`

Tasks:
- `GET /tasks`
- `POST /tasks`
- `GET /tasks/{task_id}`
- `PATCH /tasks/{task_id}`
- `POST /tasks/{task_id}/complete`

Approvals:
- `GET /approvals`
- `POST /approvals`
- `POST /approvals/{approval_id}/decisions`

Agent runs:
- `POST /cases/{case_id}/agent-runs`
- `GET /cases/{case_id}/agent-runs`
- `GET /agent-runs/{run_id}`
- `POST /agent-runs/{run_id}/retry`

Admin:
- `GET /admin/users`
- `POST /admin/users/invitations`
- `PATCH /admin/users/{user_id}`
- `GET /admin/organizations`
- `GET /admin/audit-logs`
- `GET /admin/system-health`

Use pagination and server-side filtering. Every endpoint must enforce authorization. Use FastAPI OpenAPI output as the maintained API reference.

Authentication implementation: Supabase Auth manages sign-in/session. Frontend sends access token to FastAPI. Backend verifies token and resolves current role from trusted database records. Never trust browser role state.

# 13. Security and Privacy

## Secrets
Backend environment variables:
- `ENVIRONMENT`
- `APP_SECRET`
- `CORS_ORIGINS`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_JWT_SECRET` only if required by selected verification method
- `AI_PROVIDER`
- `AI_FALLBACK_ENABLED`
- `AI_FALLBACK_PROVIDER`
- `AI_FALLBACK_MODEL`
- `DEEPSEEK_API_KEY`
- `DEEPSEEK_BASE_URL`
- `DEEPSEEK_MODEL`
- `GEMINI_API_KEY`
- `GEMINI_MODEL`

Frontend public configuration only:
- `NEXT_PUBLIC_API_BASE_URL`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`

Never expose Supabase service-role credentials, LLM keys or signing secrets through `NEXT_PUBLIC_` variables. Provide `.env.example` placeholders. Ignore `.env`, `.env.local`, credentials and secrets in Git. `.env` is a file, not a frontend folder.

## Authentication and access
- Verify tokens server-side.
- Least privilege and deny-by-default.
- Prevent insecure direct object references.
- Verify resource ownership and organization membership.
- Rate-limit public intake and authentication-sensitive endpoints.
- Avoid account enumeration.

## Files
- Allowlist file types.
- Enforce size limits.
- Verify actual MIME type.
- Generate server-side storage names.
- Store privately.
- Use short-lived signed URLs after authorization.
- Never execute uploads.
- Treat extracted text as untrusted.
- Do not expose sensitive original filenames.

## Data protection
- HTTPS in deployment.
- Provider encryption at rest.
- Data minimization.
- Do not send unnecessary identifiers to LLMs.
- Avoid storing full prompts/responses when structured assessment suffices.
- Document retention/deletion.
- Restrict exact location fields.
- Use synthetic demo data.

## Abuse prevention
- No unrestricted public search.
- No public exact-location maps.
- No facial recognition or private-person tracking.
- No automatic identity claims.
- No autonomous third-party contact.
- Suspicious submissions go to human review, not automatic rejection.
- Do not expose a person's location to a reporter or partner simply because they submitted a report.

## Audit
Record authentication/account changes, case changes, evidence submission/review, referrals, tasks, approvals, role changes, sensitive access and agent runs. Never log keys, full private attachments or unnecessary personal details.

# 14. UI / UX Design System

Design a distinctive public-safety intelligence workspace, not a generic AI admin template.

Suggested palette:

| Token | Hex | Use |
|---|---|---|
| Ink | `#14242B` | Primary dark surface |
| Deep navy | `#1D3038` | Navigation |
| Paper | `#F4F1E9` | Main canvas |
| White | `#FFFFFF` | Cards/forms |
| Teal | `#287C78` | Verified/informational |
| Amber | `#B87932` | Pending/attention |
| Coral | `#B9574F` | Critical warning |
| Slate | `#64747A` | Secondary text |
| Border | `#DCE2DE` | Dividers |

Use colour plus labels/icons; never communicate status by colour alone.

Use Manrope or Inter. Consistent type scale, spacing, page hierarchy and restrained corner radii. Avoid excessive gradients, neon, glassmorphism, giant empty hero sections and decorative animation.

Create an original wordmark treatment and simple symbol, consistent icons, useful empty states and a subtle landing visual representing connected evidence/coordination. Do not use sensational images of distressed children, surveillance imagery, fake government seals or false endorsements.

Every control must work. Include loading, empty, error, success, disabled, validation, confirmation and keyboard-focus states. Public forms must work well on mobile; responder workspace must work on desktop/tablet.

# 15. Realtime, Maps, Notifications and Storage

Realtime:
- Approval queue.
- Task status.
- New referral notification.
- Agent run status.
- Timeline updates.

Use Supabase Realtime or equivalent, filtered by permissions. If realtime fails, ordinary API refresh/polling must continue to work.

Maps:
- Leaflet with appropriate tile provider.
- Authorized case views only.
- Label locations as reported, approximate or verified.
- Show observation timestamp.
- No public exact-location map, inferred movement paths or live tracking.

Notifications:
- Implement in-app notifications first.
- External email/SMS/WhatsApp are optional and require configured providers.
- Never report delivery unless provider confirms it.

Storage:
- Private Supabase Storage buckets.
- Authorized backend/signed URL access.
- Store metadata in PostgreSQL.

# 16. Reliability and Error Handling

Frontend: network failure, expired session, duplicate submit prevention, actionable errors, preserved non-sensitive form progress.

Backend: centralized exception handling, request IDs, structured logs, validation, rate limits, transactions and bounded transient retries.

AI: handle timeout, rate limit, quota, auth failure, invalid output, schema mismatch, safety refusal and provider outage. Persist status and safe error summary. AI failure must not prevent manual case management. Never fabricate success.

Database: migrations, constraints, transaction boundaries, provider backup configuration, documented retention/recovery. Do not claim backups are active until verified.

# 17. Testing

Unit tests:
- Permissions.
- State transitions.
- Report validation.
- Evidence review.
- Duplicate/contradiction helpers.
- Approval separation.
- Provider error mapping.
- Structured-output validation.

API tests:
- Unauthenticated access denied.
- Public user cannot access internal case.
- Partner cannot read another institution's referral.
- Responder cannot access unassigned case unless authorized.
- Requester cannot approve own request.
- Unauthorized role changes denied.
- Private attachment inaccessible without permission.
- Public status endpoint returns only approved fields.

Agent tests with synthetic fixtures:
- Complete and incomplete reports.
- Ambiguous dates.
- Potential duplicate.
- Conflicting timestamps.
- Incomplete partner referral.
- Planning task with evidence references.
- Malformed output.
- Provider timeout/auth failure.
- Prompt injection embedded in submitted evidence.

Use deterministic mocked provider responses for routine tests. Add separate optional live-provider smoke tests when keys exist.

End-to-end journey A:
1. Public report submitted and persisted.
2. Responder sees review item.
3. Case created/associated.
4. Intake Agent runs.
5. Evidence Agent returns validated assessment.
6. Planning Agent proposes tasks with reasons and evidence references.
7. Responder accepts/edits/rejects.
8. Sensitive action requires supervisor approval.
9. Two-person action requires two distinct approvers.
10. Authorized task outcome recorded.
11. Reassessment triggered.
12. Timeline and audit show sequence.

End-to-end journey B:
1. Institution registers.
2. Supervisor verifies.
3. Partner user signs in.
4. Referral submitted and persisted.
5. Referral appears in responder queue.
6. Partner cannot access unrelated cases.
7. Responder reviews referral.
8. Evidence assessment available.
9. Case update follows approval policy.
10. Partner sees only permitted status.

# 18. Demo Data and Impact Measurement

Seed synthetic scenarios:
- Incomplete family report.
- Multiple evidence items.
- Potential duplicate.
- Conflicting timestamps.
- Verified partner institution.
- Partner referral.
- Pending verification task.
- Unsuccessful/rejected task.
- New information that triggers reassessment.
- Approval request.

Mark every seeded record as synthetic/demo data.

Measure prototype behaviour:
- Time to structure report.
- Missing fields identified.
- Potential duplicates/contradictions surfaced.
- Recommendations with traceable evidence references.
- Approval enforcement.
- Agent failure handling.
- End-to-end workflow completion.

These are prototype measurements, not proof of real-world recovery effectiveness or predictive accuracy.

# 19. Competitive Positioning

KHOJ complements existing public-safety response services. Do not claim to replace Mera Pyara, ZARRA, Wajood or any government/NGO service.

The team's competitor research is a set of hypotheses unless independently verified. Do not repeat unverified statistics, website defects or security claims as established facts.

Approved differentiation statement:

> KHOJ complements existing missing-person response services by helping authorized responders organize fragmented information, understand evidence uncertainty, prioritize verification and coordinate accountable next actions through human-supervised Agentic AI.

Distinctive capabilities:
1. Evidence provenance.
2. Visible uncertainty and contradictions.
3. Explainable verification prioritization.
4. Multi-agent intake/evidence/planning workflow.
5. Secure referrals from verified institutions.
6. Human authorization and auditability.
7. Reassessment while preserving decision history.

# 20. Deployment and Environment

Local README must provide exact commands for dependency installation, environment setup, migrations, synthetic seeding, starting frontend/backend and running tests.

Provide `GET /health` without revealing secrets or internal infrastructure details.

Backend `.env.example`:

```env
ENVIRONMENT=development
APP_SECRET=replace_me
CORS_ORIGINS=http://localhost:3000
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
AI_PROVIDER=gemini
AI_FALLBACK_ENABLED=false
AI_FALLBACK_PROVIDER=
AI_FALLBACK_MODEL=
GEMINI_API_KEY=
GEMINI_MODEL=
DEEPSEEK_API_KEY=
DEEPSEEK_BASE_URL=
DEEPSEEK_MODEL=
```

Frontend `.env.example`:

```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
```

Verify current SDK/provider requirements during implementation and add required configuration. Never put backend secrets in frontend env files.

Deployment documentation must cover frontend, backend, Supabase, CORS, secrets, migrations, private storage, auth redirects, health checks and backups. Do not claim deployment is complete until tested.

# 21. Implementation Sequence

Build in dependency order:
1. Inspect repository and establish architecture.
2. Environment and health checks.
3. Database schema/migrations.
4. Authentication and RBAC.
5. Case/report APIs.
6. Evidence and private file storage.
7. Partner/referral workflow.
8. Tasks and approvals.
9. DeepSeek/Gemini provider abstraction.
10. LangGraph agents and schemas.
11. Responder/supervisor UI.
12. Family/partner UI.
13. Realtime and notifications.
14. Synthetic seed data and end-to-end workflows.
15. Security tests, bug fixes and docs.
16. Clean-start verification.

A thin vertical slice may be built first, but no portal may remain disconnected.

# 22. GitHub Deliverables

Required:
- `README.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/DATABASE_SCHEMA.md`
- `docs/API_CONTRACTS.md`
- `docs/AGENT_WORKFLOW.md`
- `docs/SECURITY.md`
- `docs/SETUP.md`
- `docs/TESTING.md`
- `docs/DEPLOYMENT.md`
- `.gitignore`
- frontend/backend `.env.example`
- migrations
- seed script
- frontend/backend tests

Documentation must describe implemented behaviour, not planned features. Clearly state incomplete integrations and limitations. Use meaningful commits. Never commit secrets, private case files, build output, dependency folders or local databases.

# 23. Final Acceptance Checklist

Application:
- Frontend/backend start from documented commands.
- Migrations apply.
- Authentication works.
- Four portals work.
- Backend role/resource permissions work.

Family:
- Report submission and validation work.
- Secure reference/status works.
- No private fields leak publicly.

Responder:
- Case list/detail load from database.
- Evidence can be submitted/reviewed.
- Timeline persists.
- Tasks can be created/updated.
- AI assessments are visibly labelled.

Partner:
- Registration and supervisor verification work.
- Verified partner submits referral.
- Partner sees only its permitted data.

Supervisor:
- Approval queue works.
- Two-person approval requires distinct users.
- User/organization administration works.
- Audit access is restricted.

AI:
- DeepSeek works with configured key.
- Gemini works with configured key.
- Provider selection is configurable.
- Model IDs are configurable.
- Intake, Evidence and Planning agents run through LangGraph.
- Pydantic validation works.
- Run status and errors persist.
- Failure never fabricates success.
- Approval boundary and reassessment work.

Security:
- No secrets in frontend bundle or Git.
- Private storage is not public.
- IDOR and cross-organization tests pass.
- Public rate limits configured.
- Sensitive actions audited.
- Synthetic data labelled.

Quality:
- No dead primary navigation or non-functional visible buttons.
- No fake statistics.
- Loading/empty/error states exist.
- Core tests pass.
- Clean-start instructions verified.
- README/docs match actual implementation.

# 24. Final Instruction

Build KHOJ as a real, responsibly designed decision-support product—not a chatbot wrapped in a dashboard and not four disconnected portals.

The defining workflow is:

**Report → Structure → Assess → Prioritize → Human Review → Approve → Verify → Reassess**

DeepSeek and Gemini must be interchangeable through the backend provider abstraction. The frontend must never access either provider directly.

KHOJ must remain useful when AI is unavailable: authorized users must still review reports, manage evidence, coordinate tasks and record decisions manually.

The final repository must be understandable to a new developer, reproducible from documented instructions, secure by default and demonstrable end to end using synthetic or authorized anonymized data.

**End of KHOJ Master PRD v2.0**
