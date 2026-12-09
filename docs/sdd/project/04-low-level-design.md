# Project Low-Level Technical Design — LLD (Stage 4)

- **Project Name**: `<Project Name>`
- **References**: [`01-project-spec.md`](./01-project-spec.md) | [`03-high-level-design.md`](./03-high-level-design.md)
- **Status**: `Draft` | `In Review` | `Approved`
- **Last Updated**: `YYYY-MM-DD`
- **Approved By**: `<Name / Date>`

---

## 1. Core Data Schemas & Models
> Define foundational database tables/collections, primary keys, indexes, and shared contracts in `packages/shared`.

### Entity: `<EntityName>`
| Field | Type | Constraints | PII? | Description |
| :--- | :--- | :--- | :---: | :--- |
| `id` | `UUID` | PK | No | Unique identifier |
| `status` | `Enum` | Not Null | No | Lifecycle state |
| `createdAt` | `Timestamp` | Not Null | No | UTC creation time |

---

## 2. Base API Conventions & Error Contracts
- **Base Path & Versioning**: `/api/v1/...`
- **Standard Headers**: `Authorization`, `x-correlation-id`, `Idempotency-Key` (for mutating endpoints)
- **Standard Error Envelope (`packages/shared`)**:
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-safe error summary",
    "correlationId": "uuid",
    "details": []
  }
}
```

---

## 3. Core State Machines
```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Processing: start
    Processing --> Completed: auto_approve
    Processing --> NeedsReview: hitl_escalate
    NeedsReview --> Completed: human_approve
    NeedsReview --> Rejected: human_reject
    Processing --> Failed: unrecoverable_error
```

---

## 4. Shared Module Interfaces & AI Service Contracts
> Define foundational service interfaces across `packages/shared`, `apps/api`, `apps/ai`, and `apps/web`.

- **Shared Logger / Timer Utility**: `withStepTimer(ctx, stepName, fn) -> { result, durationMs }`
- **Audit Writer Interface**: `recordDecisionAudit(event: DecisionAuditEvent): Promise<void>`
- **AI Gateway Interface**: `classifyAndGround(input: AiRequest): Promise<AiResponse>`

---

## 5. Error, Timeout & Fallback Modes
| Dependency / Step | Timeout | Retry Policy | Fallback / Degraded Mode | Mapped `EC-*` |
| :--- | :--- | :--- | :--- | :--- |
| Primary DB | 3,000 ms | 2x exponential backoff (transient only) | Return `503 SERVICE_UNAVAILABLE` | `EC-02` |
| AI / LLM Provider | 10,000 ms | 1x retry on 429/5xx | Route to HITL queue or deterministic rule fallback | `EC-02`, `EC-03` |
| External Webhook | 5,000 ms | Dead-letter queue + async replay | Log & alert; preserve payload | `EC-02` |

---

## 6. Per-Step Latency (`durationMs`) & Audit/Decision Logging

### Structured Step Log Schema
```json
{
  "timestamp": "2026-01-01T00:00:00.000Z",
  "level": "info",
  "service": "apps/api | apps/ai",
  "correlationId": "uuid",
  "feature": "project-baseline",
  "step": "ai.classify",
  "status": "ok | error | fallback",
  "durationMs": 412,
  "metadata": { "model": "...", "attempt": 1 }
}
```

### Structured Audit / Decision Log Schema
```json
{
  "auditId": "uuid",
  "timestamp": "2026-01-01T00:00:00.000Z",
  "correlationId": "uuid",
  "actor": "system | user:<id> | ai:<model>",
  "decisionType": "routing | classification | hitl_escalation | override",
  "outcome": "auto_approved | escalated | rejected",
  "confidence": 0.87,
  "ruleOrPolicyId": "DR-01",
  "durationMs": 412,
  "redactedSummary": "PII-free summary of decision rationale"
}
```
