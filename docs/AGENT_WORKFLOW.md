# Multi-Agent Workflow (`docs/AGENT_WORKFLOW.md`)

## Graph Execution Order
`START → LoadAuthorizedContext → IntakeAgent (conditional) → EvidenceAgent → PlanningAgent → Validate (Zod) → Persist → END`

Implemented in `/server/agents/orchestrator.ts` with schemas in `/server/agents/schemas.ts` and provider adapters in `/server/agents/providers.ts`.

## Specialist Agents
1. **Intake Agent (`intake_agent`)** — Runs on `new_report`, `manual_reassessment`, or `retry`. Extracts explicitly stated fields with source references, explicit unknowns, ambiguities, and limitations.
2. **Evidence Agent (`evidence_agent`)** — Flags potential duplicates, contradictions, timestamp conflicts, and missing verification information without asserting certainty.
3. **Planning Agent (`planning_agent`)** — Proposes prioritized verification tasks with `required_role`, `approval_level`, supporting evidence IDs, and completion criteria. Tasks remain advisory until adopted by a responder.

## Safety & Provider Design
- **Untrusted Data Framing**: Case narratives and evidence records are minimized (no phone numbers, emails, or tokens) and framed strictly as untrusted data to mitigate embedded prompt injection.
- **Provider Abstraction**: `GeminiProvider` (`@google/genai` `ai.interactions.create` with `store: false` and structured JSON schema) is the default; `DeepSeekProvider` is available as an optional adapter.
- **Explicit Fallback Policy**: `AI_FALLBACK_ENABLED=false` by default.
- **No Fabricated Success**: On timeout, invalid JSON, unconfigured credentials, or schema rejection, `agent_runs.workflow_status` is saved as `failed` with zero fabricated `agent_assessments`.
