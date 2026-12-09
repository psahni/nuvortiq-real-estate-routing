# High-Level Technical Design — HLD (Stage 3) — 001-grounded-real-estate-routing: Grounded Real Estate Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **References**: [`01-spec.md`](./01-spec.md) | [`02-non-technical-design.md`](./02-non-technical-design.md)
- **Status**: `Draft`
- **Created**: `2026-12-09`
- **Approved By**: `<Pending>`

---

## 1. System Context
> Explain how `Grounded Real Estate Routing` integrates with existing system components and external actors.

---

## 2. Architecture Diagram
```mermaid
flowchart LR
    Actor["User / External Trigger"] --> Web["apps/web"]
    Web --> Api["apps/api"]
    Api --> Ai["apps/ai"]
    Api --> DB[("Database / Audit Store")]
    Shared["packages/shared"] -.-> Web
    Shared -.-> Api
    Shared -.-> Ai
```

---

## 3. Monorepo Layer & Component Boundaries
| Layer | Responsibilities for `001-grounded-real-estate-routing` | Forbidden Coupling Check |
| :--- | :--- | :--- |
| `packages/shared` | DTOs, validation schemas, error codes, audit/telemetry event types | Zero imports from `apps/*` |
| `apps/api` | Route handlers, authz, domain/routing logic, persistence, webhooks, audit writes | Invokes `apps/ai` via contract only |
| `apps/ai` | Retrieval, classification, grounding, prompts, confidence scoring | No direct writes to `apps/api` DB tables |
| `apps/web` | UI views, forms, state, API client calls | No direct imports from `apps/api` or `apps/ai` |

---

## 4. End-to-End Data Flow
1. ...
2. ...
3. ...

---

## 5. External Integrations & Webhook Contracts
| Integration | Direction | Auth / Verification | Idempotency | Failure Impact |
| :--- | :--- | :--- | :--- | :--- |
| `<None / Service>` | ... | ... | ... | ... |

---

## 6. Security, Privacy & PII Rules
- **Authn / Authz**: Server-side permission checks enforced in `apps/api`.
- **PII Handling**: Fields classified as PII; redaction/masking before logging or LLM calls.
- **Input / Output Validation**: Schema validation at API, webhook, and AI boundaries.

---

## 7. Step-Timing & Observability Hooks
- **Correlation ID**: Propagated end-to-end across layers and audit logs.
- **Instrumented Steps (`durationMs`)**:
  - `api.<step>`
  - `db.<step>`
  - `ai.<step>`
- **Key Metrics & Alerts**: Latency p95, error rate, fallback/HITL escalation rate.
