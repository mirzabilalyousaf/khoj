# Security Controls (`docs/SECURITY.md`)

## Authentication & Sessions
- Real passwords hashed with `crypto.scryptSync` (per-user 16-byte random salt) and verified via `crypto.timingSafeEqual`.
- Session tokens are random 32-byte values hashed with SHA-256 before storage in SQLite `sessions`.
- Client stores active Bearer token strictly in JS memory (`src/lib/api.ts`), never in `localStorage` or URL query strings.
- SSE (`/api/v1/events`) authenticates via `fetch` `Authorization: Bearer` header.
- Synthetic demo login (`/api/v1/auth/demo-session`) is gated by `ENABLE_DEMO_ACCOUNTS`, limited strictly to `is_demo = 1` rows, and audited.

## Authorization & Data Isolation
- Every protected `/api/v1` route enforces `requireAuth` and `requireRoles(...)` server-side.
- Verified `partner_user` accounts are scoped exclusively to their `organization_id`; pending organizations are blocked (`403`) from submitting referrals.
- Public report status lookup accepts tokens only in the POST body, compares SHA-256 hashes in constant time, and returns minimized fields only.

## Separation of Duties & Integrity
- Two-person approval decisions execute inside a SQLite `BEGIN IMMEDIATE` transaction.
- Self-approval (`requested_by === approver_id`) returns `403 SELF_APPROVAL_BLOCKED`.
- Duplicate approval by the same supervisor is blocked by both application logic (`409`) and `UNIQUE(approval_request_id, approver_id)`.
- Lifecycle state transitions for cases, evidence, tasks, and referrals are validated server-side.

## Files, Input & Abuse Controls
- All SQL statements use parameterized bindings.
- Private file uploads (`multer` memory storage) verify magic bytes (`image/png`, `image/jpeg`, `application/pdf`, `text/plain`), write UUID filenames confined to `PRIVATE_STORAGE_DIR` (`0o600`), and download only via authenticated `/api/v1/attachments/:attachmentId`.
- Rate limiting protects public and auth endpoints; `audit_logs` records actor, role, outcome, and `request_id`.
- No API keys or secrets are exposed to browser code or UI inputs.

## Instant Reporter Contact & Sighting Privacy
- Phone numbers are validated (`server/contact.ts`, E.164-like 7–15 digits) and never returned in raw form by `GET /public/cases` or `POST /public/reports/status` (reporters see `maskedPhone` only).
- Contact deep links (`https://wa.me/...` and `tel:...`) are issued only after submitting a relevant sighting AND re-checked live against `direct_contact_consent` and `contact_revoked_at` on `POST /public/sightings/:sightingId/contact-event`.
- Enumeration is prevented using a per-sighting random token (`KS-...`) stored as a SHA-256 hash (`contact_token_hash`) and compared with `crypto.timingSafeEqual`.
- Minor names are minimized in the public case directory when `approximate_age < 18`.
- Denied contact attempts (revoked consent, disallowed method, invalid token) return `403` and record `denied` entries in `audit_logs`.
