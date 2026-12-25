# Testing Strategy (`docs/TESTING.md`)

Run the automated test suite with:
```bash
npm test
```

## Coverage in `tests/khoj.test.ts`
Uses Node's built-in `node:test` runner and `node:assert/strict` against an isolated `:memory:` SQLite database and an ephemeral Express HTTP server:
1. **Migrations & Idempotent Seeding**: Running `seedDatabase` twice produces zero duplicate records.
2. **Password Hashing & Sessions**: `scrypt` verification, rejection of wrong/null passwords, session expiry, and logout deletion.
3. **Public Portal Minimization**: Report creation returns one-time token; valid POST lookup hides reporter contact and coordinates; invalid token fails.
4. **RBAC & Cross-Org Isolation**: Unauthenticated `/cases` returns `401`; `public_user` returns `403`; pending partner org referral returns `403`; verified partner cannot read another org's referral (`403`).
5. **Two-Person Approval Enforcement**: Duplicate sign by same supervisor fails (`409`), distinct second supervisor completes `2/2`, post-decision mutation fails (`409`), requester self-approval fails (`403`).
6. **State Machine Validation**: Verifies closed states reject illegal transitions.
7. **Agent Orchestrator & Providers**: Verifies structured persistence with mock `LLMProvider`, clean `failed` persistence without fabricated assessments on provider error, and safe unconfigured status for `DeepSeekProvider`.
8. **Health Endpoint**: Confirms no API keys or secrets leak in `/api/v1/health`.
9. **Instant Reporter Contact & Sighting Communication**: Covers WhatsApp Click-to-Chat deep-link generation, SIM `tel:` link generation, consent enabled/disabled, WhatsApp-only & call-only preferences, unauthorized attempts & phone non-disclosure, minor name minimization, live permission revocation, case/evidence/timeline/audit association, and invalid/missing phone validation.

## Not Automated / Manual Pending Checks
- Live end-to-end DeepSeek calls (requires supplying `DEEPSEEK_API_KEY`).
- Live Gemini call verification depends on `GEMINI_API_KEY` being present in the runtime environment.
- Hosted PostgreSQL/Supabase migration testing (not used in this SQLite modular monolith).
