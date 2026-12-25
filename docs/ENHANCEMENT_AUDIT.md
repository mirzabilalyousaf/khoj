# KHOJ Enhancement Audit & Status (`docs/ENHANCEMENT_AUDIT.md`)

## Actual Technology Stack (Preserved)
The repository runs as a single-container full-stack TypeScript application — preserved without rebuild or technology replacement:
- Frontend: React 19, Vite 8, Tailwind CSS v4, Leaflet, PWA (`vite-plugin-pwa`), EN/UR RTL bilingual UI
- Backend: Express 4 (`/api/v1`), Zod validation, Server-Sent Events realtime hub
- Database: SQLite (`node:sqlite` WAL mode) with versioned migrations (`v1`–`v12`)
- AI Layer: Server-side `@google/genai` (`gemini-helium` default, `gemini-3.5-flash-lite`, `gemini-4-hydrogen`) + DeepSeek adapter via shared `LLMProvider`
- Auth & Security: `scrypt` password hashing, DB-backed Bearer tokens held in memory, SHA-256 hashed public tracking/sighting tokens, server-side RBAC, audit logging, rate limiting

*(Note: The repository does not use Next.js, Python/FastAPI, PostgreSQL/Supabase, or LangGraph; it uses the modular Express + React + SQLite + TypeScript state-graph architecture documented in `docs/ARCHITECTURE.md`.)*

## Migration v12 (`case_closure_reopen_and_social_announcements`)
- Added closure/reopen columns to `cases`: `closure_reason`, `verification_summary`, `resolved_at`, `closed_at`, `closed_by`, `reopened_at`, `reopened_by`, `reopen_reason`.
- Added `social_announcements` table tracking channel, template type, sanitized body, privacy checks JSON, consent verification, approval status, publisher metadata, and optional verified external post URL.

## New API Endpoints
- `POST /api/v1/cases/:caseId/close` — Supervisor/Admin only. Records `resolved` or `closed` outcome, closure reason, verification summary, public-safe reporter status note, notifications, timeline event, and audit entry. Auto-hides public photos.
- `POST /api/v1/cases/:caseId/reopen` — Supervisor/Admin only. Reopens `resolved`/`closed` cases to `active` with mandatory reason, notification, timeline, and audit trail.
- `GET /api/v1/social/channels` — Exposes the 3 official KHOJ channels and honest automation capability notes.
- `GET /api/v1/cases/:caseId/announcements` — Staff listing of case announcements.
- `GET /api/v1/announcements` — Supervisor/Admin review queue.
- `POST /api/v1/cases/:caseId/announcements/draft` — Generates public-safe announcement, strips phone numbers/emails/CNICs, evaluates privacy checks, excludes confidential hospital/deceased categories by default.
- `POST /api/v1/announcements/:announcementId/review` — Supervisor/Admin approval (requires consent verification) or rejection; approved posts enter `manual_ready`.
- `POST /api/v1/announcements/:announcementId/mark-published` — Supervisor/Admin records manual publication with validated `http://` or `https://` post URL.

## Official Social Channels & External Automation Status
- **WhatsApp Channel** (`https://whatsapp.com/channel/0029Vb8zaRXBPzjcmXMjUZ1e`): **Manual publish mode**. Standard WhatsApp Business Cloud API does not expose automated posting to WhatsApp Channels.
- **Instagram** (`https://www.instagram.com/khojofficials/`): **Manual publish mode** until verified Meta Business account + `instagram_content_publish` Graph API credentials are configured server-side.
- **Facebook** (`https://www.facebook.com/share/1AHosKuiXV/`): **Manual publish mode** until Facebook Pages API (`pages_manage_posts`) credentials are configured server-side.

## Feature Status Matrix
- Guided multi-step public reporting (person, unidentified, vehicle, document, property; missing/found): **Fully implemented and tested**
- Secure SHA-256 token case tracking & direct contact revocation: **Fully implemented and tested**
- Four integrated role-separated portals (Public, Responder, Supervisor/Admin, Partner): **Fully implemented and tested**
- Instant WhatsApp (`wa.me`) & SIM (`tel:`) deep-link contact with live consent checks: **Fully implemented and tested**
- Map-based sighting reporting + finder navigation link to submitted spot: **Fully implemented**
- Structured supervisor case resolution, formal closure, and audited reopening: **Fully implemented and tested**
- Geometric robotic AI Assistant identity (`KhojBotAvatar`) integrated with Voice Assistant: **Fully implemented**
- Public-safe announcement drafting, PII redaction, consent gate, approval queue & publish tracking: **Fully implemented and tested**
- Automated social posting to WhatsApp Channel: **Blocked by external platform limitation** (no official API)
- Automated social posting to Instagram & Facebook: **Blocked by missing external credentials** (manual publish workflow active)
- Hospital/deceased-person default public-post exclusion: **Fully implemented**
- Redis / distributed job queue / OpenTelemetry: **Planned** (not added; single-container SQLite/Express is sufficient for pilot scale)
