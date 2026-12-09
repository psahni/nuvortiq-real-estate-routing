# Low-Level Technical Design — LLD (Stage 4) — 001-grounded-real-estate-routing: Grounded Real Estate Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **References**: [`01-spec.md`](./01-spec.md) | [`03-high-level-design.md`](./03-high-level-design.md)
- **Status**: `Draft`
- **Created**: `2026-12-09`
- **Approved By**: `<Pending>`

---

## 1. Data Schemas & Models
### Persistence Schema (DB / Store)
| Table / Collection | Field | Type | Constraints / Index | PII? | Notes |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `<table_name>` | `id` | `UUID` | PK | No | ... |

### Shared Contracts (`packages/shared`)
```ts
// Define request/response DTOs, enums, and validation schemas
```

---

## 2. API Request / Response Contracts
### Endpoint: `<METHOD> /api/v1/<resource>`
- **Auth / Scope**: ...
- **Headers**: `Authorization`, `x-correlation-id`, `Idempotency-Key` (if mutating)
- **Request Body**:
```json
{}
```
- **Success Response (`200` / `201`)**:
```json
{}
```
- **Error Responses**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `409 CONFLICT`, `503 DEPENDENCY_UNAVAILABLE`

---

## 3. State Machine & Transitions
```mermaid
stateDiagram-v2
    [*] --> Initial
    Initial --> Active: trigger
    Active --> Completed: succeed
    Active --> Escalated: hitl_required
    Active --> Failed: error
```

| Current State | Event / Trigger | Guard Condition | Next State | Side Effects / Audit Event |
| :--- | :--- | :--- | :--- | :--- |
| `Initial` | `trigger` | Valid input | `Active` | Emit state transition audit |

---

## 4. Module Interfaces & AI Contracts
- **`packages/shared`**: `<exported schemas/types/helpers>`
- **`apps/api`**: `<controller/service/repository signatures>`
- **`apps/ai`**: `<prompt/retrieval/classifier input & structured output contract, grounding check, confidence threshold>`
- **`apps/web`**: `<components, hooks, API client functions>`

---

## 5. Error, Timeout & Fallback Modes
| Failure Point | Timeout | Retry Policy | Fallback Behavior | User-Safe Message | Mapped `EC-*` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Input validation | N/A | None | Reject `400` | Clear field errors | `EC-01` |
| AI / External call | `<ms>` | `<policy>` | `<degraded/HITL route>` | Safe status notice | `EC-02` |

---

## 6. Per-Step Latency (`durationMs`) & Audit / Decision Logging
### Step-Timing Log Events
| Step Name | Layer | Logged Fields |
| :--- | :--- | :--- |
| `grounded-real-estate-routing.validate` | `apps/api` | `correlationId`, `step`, `status`, `durationMs` |
| `grounded-real-estate-routing.ai_infer` | `apps/ai` | `correlationId`, `step`, `status`, `durationMs`, `model`, `confidence` |
| `grounded-real-estate-routing.persist` | `apps/api` | `correlationId`, `step`, `status`, `durationMs` |

### Audit / Decision Events (PII-Free)
| Event Type | Trigger | Required Fields |
| :--- | :--- | :--- |
| `decision.routed` | Routing rule evaluated | `auditId`, `correlationId`, `actor`, `ruleOrPolicyId`, `outcome`, `confidence`, `durationMs`, `redactedSummary` |
