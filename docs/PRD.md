# KHOJ Product Requirements Summary (`docs/PRD.md`)

Authoritative source: `KHOJ_Master_PRD_v2_DeepSeek_Gemini.md` (Team Prompt Pilots).

## Mission
Deliver a human-supervised, uncertainty-aware decision-support and coordination platform for missing-person response that strengthens — rather than replaces — existing government and humanitarian services.

## Non-Negotiable Principles
- **Explicit uncertainty over false certainty**: Unknowns are preserved at intake; AI outputs are advisory and never silently promoted to verified facts.
- **Human-in-the-loop accountability**: Evidence verification, referrals, and public appeals require explicit human review; sensitive actions require two distinct supervisor approvals.
- **Privacy & data minimization**: Public status lookup uses POST body verification tokens hashed with SHA-256 and returns only approved public-safe summaries.
- **Strict authorization**: Backend RBAC, resource-level checks, partner verification locks, and cross-organization isolation enforced server-side.
- **Honest AI failure handling**: Malformed, unconfigured, or failing LLM calls record `workflow_status = 'failed'` cleanly without fabricating results.
- **Active provider alignment**: Configured to run with **Gemini (`GEMINI_API_KEY`)** as the default provider, with **DeepSeek** retained behind the shared `LLMProvider` adapter.

## Instant Reporter Contact & Sighting Communication (Official MVP Module)
- **Zero-cost deep links**: Supports both **WhatsApp Click-to-Chat** (`https://wa.me/...` with safe case reference & unverified-sighting message) and native **SIM Call** (`tel:...`) without paid telephony APIs.
- **Explicit & revocable consent**: During report submission (and later via Check Status), reporters provide an optional phone number, select WhatsApp, SIM Call, or both, explicitly opt in to direct contact, and may update or revoke permission at any time.
- **Finder workflow**: Public users browse minimized active cases (`GET /api/v1/public/cases`), click **I Spotted This Person**, submit sighting details, review the unverified-sighting safety warning, and receive only reporter-authorized contact options.
- **Safety & privacy**: Raw phone numbers are never exposed on public APIs. Server-side authorization checks live consent and revocation via SHA-256 `sightingToken` on every contact event. Minor subject names are masked on the public directory when approximate age `< 18`. Every sighting queues an `unreviewed` `witness_statement` evidence record and logs timeline/audit events.
- **Stack note**: Implemented on the active single-container React 19 / Vite + Express `/api/v1` + SQLite (`node:sqlite`) monolith, preserving all existing KHOJ governance and multi-agent capabilities.
