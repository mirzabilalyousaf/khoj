# KHOJ — Uncertainty-Aware Agentic AI Intelligence & Coordination Platform

**Team:** Prompt Pilots  
**Lead:** Mirza Muhammad Bilal Yousaf  
**Members:** Muhammad Rohan Ashraf, Muhammad Mustafa Khan

KHOJ complements existing missing-person response services by helping authorized responders organize fragmented information, examine evidence uncertainty, prioritize verification tasks, and coordinate accountable follow-up actions through human-supervised Agentic AI.

> **Synthetic Demonstration Notice:** This release ships with clearly labelled synthetic demonstration records only. It does not integrate with live government registries, Mera Pyara, ZARRA, CCTV networks, or facial recognition systems.

## Core Workflow

`Report → Structure → Assess → Prioritize → Human Review → Approve → Verify → Reassess`

## Four Interconnected Portals (One Backend & Database)

1. **Public / Family Portal** — Submit missing-person reports (unknowns permitted), upload private attachments, receive a one-time verification token, check limited status safely via POST, submit follow-up updates, and apply as an institutional partner.
2. **Responder Intelligence Portal** — Live permission-filtered dashboard counts, intake report review queue, searchable case workspace (Overview, Evidence, Intelligence Assessments, Tasks, Referrals, Approvals, Timeline, Restricted Map), and multi-agent reassessment triggers.
3. **Supervisor / Admin Portal** — Approval queue with enforced **two-person separation of duties**, partner organization verification, user/role management, agent execution monitoring, immutable audit log viewer, and system/provider health panel.
4. **Partner / Institution Portal** — View organization verification status, submit structured referrals (blocked until verified), and track own-institution referrals with approved status updates only.

## Architecture (Runtime Adaptation)

To deliver a fully runnable, self-contained, single-container modular monolith inside this Node.js runtime:

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Leaflet (restricted authorized maps only), Lucide icons
- **Backend:** Express (`server.ts`), Zod request/output validation, Multer private uploads with magic-byte MIME verification, Server-Sent Events (SSE) for permission-filtered live updates
- **Database:** Relational SQLite (`node:sqlite`, WAL mode, foreign keys ON, unique constraints, versioned migration runner, ACID transactions)
- **AI Orchestration:** Typed state-graph orchestrator running **Intake Agent**, **Evidence Intelligence Agent**, and **Planning Agent** behind a provider abstraction (`LLMProvider`)
- **AI Providers:** **Google Gemini** (default active provider via server-side `@google/genai` Interactions API using `GEMINI_API_KEY`) and **DeepSeek** (optional compatible adapter via `DEEPSEEK_API_KEY`)

See `docs/ARCHITECTURE.md` for full rationale and mapping against the Master PRD v2.0.

## Quick Start

```bash
npm install
cp .env.example .env
# Configure GEMINI_API_KEY in .env (or AI Studio Settings -> Secrets)
npm run db:seed
npm run dev
```

App runs on `http://localhost:3000`.

## Key Commands

- `npm run dev` — Start Express + Vite full-stack server on port 3000
- `npm run build` — Build frontend (`dist/`) and bundle server (`dist/server.mjs`)
- `npm run start` — Run production bundle
- `npm run lint` — TypeScript type check (`tsc --noEmit`)
- `npm run db:seed` — Seed idempotent synthetic demo records
- `npm test` — Run automated security, RBAC, state-machine, schema, and database tests
- `npm run smoke:ai` — Run optional live smoke test against the configured AI provider

## Synthetic Demo Accounts

When `ENABLE_DEMO_ACCOUNTS=true` (development/demo only; set `false` in production):

| Role | Email | Purpose |
|---|---|---|
| Responder | `responder@khoj.demo` | Assigned to `KHOJ-CASE-2026-0142` |
| Supervisor 1 | `supervisor@khoj.demo` | Primary approver & partner verifier |
| Supervisor 2 | `supervisor2@khoj.demo` | Second distinct approver for dual sign-off |
| Admin | `admin@khoj.demo` | Role management, audit logs, system health |
| Partner User | `partner@khoj.demo` | Verified Civic General Hospital Desk |
| Family Reporter | `family@khoj.demo` | Public least-privilege account |

**Demo Status Lookup:** Reference `KHOJ-RPT-SYNT-0001` / Token `SYNT-TOKEN-0142`.

**Default Demo Password:** Configured via `DEMO_ACCOUNT_PASSWORD` (default `KhojDemo!2026` strictly for `@khoj.demo` synthetic records).

## Documentation Index

- [PRD Summary](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Database Schema](docs/DATABASE_SCHEMA.md)
- [API Contracts](docs/API_CONTRACTS.md)
- [Agent Workflow](docs/AGENT_WORKFLOW.md)
- [Security & Privacy](docs/SECURITY.md)
- [Setup Guide](docs/SETUP.md)
- [Testing Guide](docs/TESTING.md)
- [Deployment Guide](docs/DEPLOYMENT.md)

## Known Limitations

- Uses persistent relational SQLite (`node:sqlite`) rather than hosted Supabase PostgreSQL in this standalone runtime; migration SQL preserves relational parity (UUID keys, FKs, CHECK constraints, unique partial indexes).
- DeepSeek adapter is implemented and unit-tested for unconfigured safety; live DeepSeek smoke test requires `DEEPSEEK_API_KEY`.
- External SMS/Email/WhatsApp notifications are not wired; in-app + SSE notifications are active.
- Not validated for real-world emergency operations; synthetic data only.
