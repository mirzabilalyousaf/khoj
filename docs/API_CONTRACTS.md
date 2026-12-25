# API Contracts (`docs/API_CONTRACTS.md`)

Base prefix: `/api/v1`. All responses use structured envelopes:
- Success: `{ "ok": true, "data": ... }`
- Error: `{ "ok": false, "error": { "code": "...", "message": "...", "details": {} } }`

## Health & Auth
- `GET /health` — Provider readiness & demo mode flag (no secrets).
- `GET /auth/demo-accounts` — Lists synthetic demo accounts when enabled.
- `POST /auth/demo-session` — Starts audited session strictly for `is_demo = 1` rows.
- `POST /auth/login` — Verifies `scrypt` password hash and creates DB session.
- `POST /auth/register` — Registers `public_user` account.
- `GET /auth/me` — Current authenticated user profile.
- `POST /auth/logout` — Revokes active Bearer token.
- `GET /events` — Authenticated permission-filtered SSE stream.

## Public Portal
- `POST /public/reports` — Submits report with optional `contactPhone`, `contactMethods` (`whatsapp`/`call`), and `directContactConsent`; returns one-time verification token.
- `POST /public/reports/status` — POST body token lookup returning minimized public-safe status plus `contactPreferences` (`maskedPhone` only, never raw phone).
- `POST /public/reports/:reportId/updates` — Adds verified follow-up update.
- `PATCH /public/reports/:reportId/contact-preferences` — Token-authenticated update or revocation of direct-contact phone, methods, and consent.
- `GET /public/cases` — Minimized active case directory for finder sightings (masks minor names when age `< 18`; never returns phone numbers/coordinates).
- `POST /public/cases/:caseRefOrId/sightings` — Records unverified sighting, inserts `unreviewed` `witness_statement` evidence row, logs timeline/audit events, and returns SHA-256-backed `sightingToken` + authorized deep links.
- `POST /public/sightings/:sightingId/contact-event` — Re-verifies `sightingToken` and live reporter consent/revocation before logging `whatsapp_initiated_at`/`call_initiated_at` and returning `redirectUrl`.
- `POST /organizations/apply` — Partner organization onboarding request.

## Responder / Case Operations (`responder`, `supervisor`, `admin`)
- `GET /dashboard/summary`, `GET /reports`
- `GET /cases`, `POST /cases`, `GET /cases/:caseId`, `PATCH /cases/:caseId`, `GET /cases/:caseId/timeline`, `GET /cases/:caseId/sightings`
- `GET /cases/:caseId/evidence`, `POST /cases/:caseId/evidence` (supports multipart upload), `POST /evidence/:evidenceId/review`
- `GET /attachments/:attachmentId` — Authenticated private download with path confinement.
- `GET /tasks`, `POST /tasks`, `PATCH /tasks/:taskId`
- `POST /cases/:caseId/agent-runs`, `GET /cases/:caseId/agent-runs`, `GET /agent-runs/:runId`, `POST /agent-runs/:runId/retry`

## Referrals (`responder`, `supervisor`, `admin`, `partner_user`)
- `GET /referrals`, `GET /referrals/:referralId`, `POST /referrals`, `POST /referrals/:referralId/review` (staff only)
- Verified `partner_user` accounts are strictly isolated to their own `organization_id`. Pending organizations receive `403`.

## Approvals, Notifications & Admin
- `GET /approvals`, `POST /approvals`, `POST /approvals/:approvalId/decisions` (`supervisor`, `admin` only; enforces separation of duties)
- `GET /notifications`, `POST /notifications/:id/read`
- `GET /admin/users`, `PATCH /admin/users/:userId` (`admin` only)
- `GET /admin/organizations`, `POST /admin/organizations/:orgId/verify`
- `GET /admin/audit-logs`, `GET /admin/agent-runs`, `GET /admin/system-health`
