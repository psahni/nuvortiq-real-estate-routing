# Project High-Level Technical Design — HLD (Stage 3)

- **Project Name**: `<Project Name>`
- **References**: [`01-project-spec.md`](./01-project-spec.md) | [`02-non-technical-design.md`](./02-non-technical-design.md)
- **Status**: `Draft` | `In Review` | `Approved`
- **Last Updated**: `YYYY-MM-DD`
- **Approved By**: `<Name / Date>`

---

## 1. System Context & Tech Stack Decisions
- **Frontend (`apps/web`)**: `<e.g., Next.js / React / Vite / TypeScript>`
- **Backend (`apps/api`)**: `<e.g., FastAPI / NestJS / Express / Go>`
- **AI Layer (`apps/ai`)**: `<e.g., Python / TypeScript AI SDK / LangGraph / Vector DB>`
- **Shared (`packages/shared`)**: `<e.g., Zod / JSON Schema / OpenAPI / Pydantic contracts>`
- **Data Stores**: `<e.g., PostgreSQL, Redis, Object Storage, Vector Store>`
- **Key Architectural Trade-offs**: ...

---

## 2. System Architecture Diagram
```mermaid
flowchart LR
    User["Users / Operators"] --> Web["apps/web (Frontend)"]
    Ext["External Webhooks / Systems"] --> Api["apps/api (Backend)"]
    Web -->|"REST / RPC (Shared Contracts)"| Api
    Api -->|"AI Service Contract"| Ai["apps/ai (AI Layer)"]
    Api --> DB[("Primary DB / Audit Store")]
    Ai --> LLM["LLM / Embedding Providers"]
    Ai --> Vec[("Vector / Knowledge Store")]
    Shared["packages/shared (Schemas, Events, Errors)"] -.-> Web
    Shared -.-> Api
    Shared -.-> Ai
```

---

## 3. Monorepo Layer & Component Boundaries
- **`apps/web` (Frontend)**: UI rendering, forms, dashboards, client-side validation. Communicates exclusively with `apps/api` via versioned contracts from `packages/shared`.
- **`apps/api` (Backend)**: Authentication/authorization, domain & routing logic, persistence, transactional integrity, webhook verification, and audit logging.
- **`apps/ai` (AI Layer)**: Retrieval, classification, grounding, prompt/agent orchestration, output schema validation, and confidence scoring. Never bypasses `apps/api` authz or directly mutates backend transactional tables.
- **`packages/shared` (Shared Contracts)**: DTOs, validation schemas, error codes, telemetry/audit event types, and pure helpers. Zero dependencies on `apps/*`.

---

## 4. End-to-End Data Flow
1. Request/event enters `apps/web` or `apps/api` with a generated/propagated `correlationId`.
2. `apps/api` validates authn/authz and input schema (`packages/shared`).
3. When AI reasoning is required, `apps/api` invokes `apps/ai` with scoped context and timeout budget.
4. `apps/ai` performs retrieval/classification/grounding, records step `durationMs`, and returns structured output + confidence.
5. `apps/api` applies routing/HITL rules, persists state + structured audit decision record, and returns response.

---

## 5. External Integrations & Webhook Contracts
| Integration | Direction | Auth / Verification | Idempotency Strategy | Rate Limits / Quotas |
| :--- | :--- | :--- | :--- | :--- |
| `<Service A>` | Inbound Webhook | HMAC signature + timestamp check | `eventId` dedupe key | ... |
| `<LLM Provider>` | Outbound | API key via secret manager | Request ID | ... |

---

## 6. Security, Privacy & PII Rules
- **Authentication & Authorization**: ...
- **PII Classification & Handling**: What fields are PII; encryption at rest/in transit; redaction rules before logging or sending to external LLMs.
- **AI Safety**: Prompt-injection mitigation, output schema enforcement, grounding verification, and tenant isolation in retrieval.
- **Secrets Management**: Environment variables / secret manager only; never committed to git.

---

## 7. Observability & Step-Timing Hooks
- **Correlation**: `x-correlation-id` propagated across `apps/web` -> `apps/api` -> `apps/ai` -> logs/audit records.
- **Step Timing (`durationMs`)**: Instrumented at API ingress, DB queries, external calls, retrieval, LLM inference, and post-processing.
- **Audit Trail**: Immutable append-only decision log for routing, AI scores, and HITL actions.
- **Alerting / SLOs**: Error rate, p95 latency, fallback/HITL escalation rate.
