# KHOJ System Architecture (`docs/ARCHITECTURE.md`)

## Modular Monolith Layout
```
/server.ts                  Express bootstrap, DB init, optional seed, Vite/static serving
/server/config.ts           Centralized typed env config
/server/db.ts               SQLite (node:sqlite) WAL connection, migrations, transactions
/server/auth.ts             scrypt hashing, DB-backed Bearer sessions, RBAC, audit helpers
/server/seed.ts             Idempotent synthetic demonstration data seeder
/server/realtime.ts         Permission-filtered SSE event hub
/server/api.ts              Complete /api/v1 REST API router
/server/agents/schemas.ts   Zod output schemas + lifecycle state transition maps
/server/agents/providers.ts LLMProvider abstraction (GeminiProvider + DeepSeekProvider)
/server/agents/orchestrator.ts Trigger-aware state-graph workflow
/src/lib/api.ts             Typed /api/v1 client (in-memory token + fetch SSE stream)
/src/components/EvidenceMap.tsx Uncertainty-aware Leaflet map
/src/components/ToastStack.tsx  Inline transient notifications
/src/portals/*View.tsx      Four interconnected API-connected portals
/src/App.tsx                3-zone shell, session switching, login modal, RTL/theme
/tests/khoj.test.ts         Node test runner integration & security test suite
```

## Key Architectural Decisions
- **Runtime Adaptation**: Adapted from conceptual FastAPI + Next.js + Supabase Postgres + LangGraph to a single-container Express + React/Vite + `node:sqlite` + typed TS state-graph orchestrator so the entire platform runs reliably with zero external infra dependencies.
- **In-Memory Bearer Tokens**: Avoids cross-site cookie issues inside preview iframes and removes token exposure from `localStorage` and SSE query strings.
- **Separated Facts vs Assessments**: AI outputs are persisted exclusively in `agent_assessments` linked to `agent_runs`, never mutating `cases` or `evidence` facts automatically.
