---
name: design-architect
description: Guides Stages 2, 3, and 4 — Non-Technical Design (`02-non-technical-design.md`), High-Level Technical Design (`03-high-level-design.md`), and Low-Level Technical Design (`04-low-level-design.md`).
---

# Design Architect Skill (Stages 2, 3 & 4)

Use this skill after **Stage 1 (`01-spec.md`) is Approved** to author the three design layers in order:
- **Stage 2**: Non-Technical Design (`02-non-technical-design.md`)
- **Stage 3**: High-Level Technical Design / HLD (`03-high-level-design.md`)
- **Stage 4**: Low-Level Technical Design / LLD (`04-low-level-design.md`)

---

## Stage 2 — Non-Technical Design (`02-non-technical-design.md`)

**Audience**: Product owners, business stakeholders, operators, and engineers. Keep it plain-language and jargon-free.

Must cover:
1. **End-to-End User Journeys**: Step-by-step narrative for each persona (happy path + key exception paths).
2. **Business & Stakeholder Workflows**: How work moves across teams, queues, approvals, and notifications.
3. **Role Interactions & Permissions Matrix**: Who can view, trigger, approve, override, or audit each action.
4. **Human-in-the-Loop (HITL) Boundaries**: Where automation stops, what triggers human review/escalation, SLA expectations, and how human overrides are captured.
5. **Decision & Routing Rules**: Clear plain-language rules/tables (thresholds, priority tiers, fallback routing) mapped to `FR-*` IDs.

---

## Stage 3 — High-Level Technical Design (`03-high-level-design.md`)

**Preparation**: On a non-trivial codebase, invoke `.agents/agents/researcher.md` first to map existing modules, contracts, and constraints.

Must cover:
1. **System Context & Scope**: How this feature fits into the overall system and external actors.
2. **Architecture Diagram**: Clear ASCII or Mermaid diagram showing `apps/web`, `apps/api`, `apps/ai`, `packages/shared`, data stores, and external services.
3. **Monorepo Layer & Component Boundaries**: Exact responsibilities of `apps/web`, `apps/api`, `apps/ai`, and `packages/shared`, explicitly upholding `AGENTS.md` dependency rules.
4. **End-to-End Data Flow**: Sequence of calls (sync/async) from user action or webhook trigger to persistence and response.
5. **External Integrations & Webhook Contracts**: Third-party APIs, webhook verification, idempotency strategy, and rate-limit considerations.
6. **Security, Privacy & PII Rules**: Authn/authz enforcement points, PII classification, redaction/masking rules, encryption, and prompt-injection/data-leakage defenses (for AI flows).
7. **Observability & Step-Timing Hooks**: Correlation ID propagation, key workflow steps instrumented with `durationMs`, metrics, and alert thresholds.

---

## Stage 4 — Low-Level Technical Design (`04-low-level-design.md`)

**Goal**: Provide implementation-ready technical specifications so Stage 5 planning and Stage 6 coding require zero guesswork.

Must cover:
1. **Data Schemas & Models**: Database tables/collections, indexes, migrations, and shared DTO/validation schemas in `packages/shared`.
2. **API Request/Response Contracts**: Endpoints, HTTP methods, headers, auth scopes, request/response JSON shapes, status codes, and standardized error payloads.
3. **State Machines & Lifecycle Transitions**: Allowed states, transition triggers, guards, and invalid-transition handling.
4. **Module Interfaces & AI Contracts**: Concrete function/service signatures across `apps/web`, `apps/api`, and `apps/ai` (including prompt inputs/outputs, structured output schemas, retrieval filters, grounding checks, and confidence thresholds).
5. **Error, Timeout & Fallback Modes**: Per-dependency timeouts, retry/backoff policies, circuit breakers, degraded UX/fallback behavior, and mapping to `EC-*`.
6. **Per-Step Latency (`durationMs`) & Audit/Decision Logging**:
   - Exact structured log schema (`timestamp`, `correlationId`, `feature`, `step`, `status`, `durationMs`, `metadata`).
   - Exact audit/decision event schema for routing choices, AI classifications/scores, HITL escalations, and state changes (PII-free).

---

## Review & Approval Gate

- Before presenting Stage 4 for user approval, optionally run `.agents/agents/reviewer.md` against `01-spec.md` + `03-high-level-design.md` + `04-low-level-design.md` to catch architectural, security, or traceability gaps early.
- Mark each completed stage `In Review`, present key design decisions/trade-offs to the user, and wait for explicit approval before advancing to Stage 5.
