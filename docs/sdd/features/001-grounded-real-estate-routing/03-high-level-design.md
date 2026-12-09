# High-Level Technical Design — HLD (Stage 3) — 001-grounded-real-estate-routing: Grounded Real Estate Q&A, Qualification & Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **Slug**: `grounded-real-estate-routing`
- **Owner**: Prashant Sahni (Nuvortiq)
- **References**: [`01-spec.md`](./01-spec.md) | [`02-non-technical-design.md`](./02-non-technical-design.md)
- **Status**: `Approved`
- **Created**: `2026-12-09`
- **Approved By**: `Prashant Sahni (2026-12-09)`

---

## 1. Architectural Goals & System Context

### Architectural Goals
- Keep the system modular, simple to read, and easy to maintain across small, focused, single-purpose functions (`NFR-01`).
- Cleanly separate **user interface** (`apps/web`), **backend routing/state/persistence** (`apps/api`), **AI grounding/classification** (`apps/ai`), and **shared contracts** (`packages/shared`) inside the monorepo.
- Enforce **grounded answers first, deterministic routing always**, with safe fallbacks and per-step timing (`durationMs`) rather than heavy infrastructure or APM overhead in the MVP (`NFR-02`, `NFR-03`).

### System Context
`001-grounded-real-estate-routing` is the MVP conversational Q&A, lead qualification, and deterministic routing core. It interacts with:
- **Visitors** (Buyers, Investors, Sellers/Probate, Partners, General FAQ) via the web chat/enquiry interface (`apps/web`).
- **Authorized Agents / Operations Reviewers & Admins** via protected internal lead and escalation review views (`apps/web` backed by server-side authz in `apps/api`).
- **Approved Knowledge Corpus** (curated, versioned, non-expired real estate documents with approval metadata).
- **LLM / AI Provider** (invoked strictly through bounded helpers in `apps/ai` with timeouts and safe fallbacks).
- **Downstream Automation / Consumers** (e.g., `n8n` webhooks receiving versioned events: `lead.qualified`, `query.escalated`, `viewing.requested`).

---

## 2. Architecture Diagram

```mermaid
flowchart LR
    Visitor["Visitor (Buyer / Investor / Seller / Partner)"] --> Web["apps/web\n(Chat UI & Protected Agent Views)"]
    Agent["Agent / Ops Reviewer\n(Authenticated)"] --> Web

    Web -->|"Versioned HTTP API\n+ Correlation ID"| Api["apps/api\n(Validation, Authz, Deterministic Routing,\nScoring, State, Audit & Outbox)"]

    Api -->|"Bounded Contract Calls\n(Classify, Retrieve, Draft)"| Ai["apps/ai\n(Classification, Grounding Checks,\nDraft Generation)"]
    Ai -->|"Approved & Non-Expired Docs"| KB[("Approved Knowledge Store")]
    Ai -->|"Timeout-Guarded Inference"| LLM["External AI / LLM Provider"]

    Api --> DB[("Primary Store\n(Sessions, Leads, Escalations,\nIdempotency Keys, Outbox)")]
    Api --> Audit[("PII-Safe Audit & Timing Log\n(durationMs + Routing Decisions)")]
    Api -->|"Versioned Events (Async/Retry)\nlead.qualified / query.escalated / viewing.requested"| Webhook["Downstream Consumers\n(e.g., n8n / CRM)"]

    Shared["packages/shared\n(DTOs, Schemas, Routing Enums,\nEvent Contracts, Error Codes)"] -.-> Web
    Shared -.-> Api
    Shared -.-> Ai
```

### High-Level Turn Flow
```text
[Visitor / Web Chat / Enquiry]
        │
        ▼
[apps/web] ──► [apps/api]
                 ├── 1. Validate request & check idempotency key (EC-05, EC-06)
                 ├── 2. Classify persona/intent & retrieve approved sources (apps/ai) [time: classifyMs, retrieveOrGateMs]
                 ├── 3. Score qualification signals & enforce policy/grounding rules (apps/api) [time: scoreMs]
                 ├── 4. Pick deterministic route + draft safe response/handoff (apps/ai / apps/api) [time: draftMs]
                 ├── 5. Save session/lead/audit/timing log & handle AI timeout/error fallback (EC-07) [time: totalMs]
                 └── 6. Emit versioned event (lead.qualified / query.escalated / viewing.requested) ──► [Downstream / n8n]
```

---

## 3. Monorepo Layer & Component Boundaries

| Layer | Responsibilities for `001-grounded-real-estate-routing` | Forbidden Coupling Check (`AGENTS.md` §2) |
| :--- | :--- | :--- |
| **`packages/shared`** | Shared types, Zod/JSON validation schemas, routing decision enums (`ANSWER_GROUNDED`, `QUALIFY_AND_CAPTURE`, `ESCALATE_TO_HUMAN`, `SAFE_DEFLECTION`), persona/role enums, lead priority tags (`Hot`, `Warm`, `Nurture`), standardized error codes, audit/timing log schemas, and versioned event payload contracts (`lead.qualified`, `query.escalated`, `viewing.requested`). | **Zero imports** from `apps/*`. Pure types, schemas, and utilities only. |
| **`apps/ai`** | Bounded AI & retrieval helpers: persona/intent classification (`FR-01`), approved-source retrieval and freshness/grounding checks (`FR-02`), and constrained response/handoff brief drafting. Strictly advisory—holds **no final authority** over routing policy, commitments, or handoffs. | May import from `packages/shared`. **Never** mutates `apps/api` transactional tables, bypasses authz, or emits downstream webhooks directly. |
| **`apps/api`** | Core backend orchestration: request schema validation (`EC-05`), idempotency/replay handling (`EC-06`), deterministic policy/grounding gating (`FR-02`, `EC-01`, `EC-02`), lead qualification merge & priority scoring (`FR-03`), deterministic routing (`FR-04`), persistence (sessions, leads, escalations, outbox), step timing (`durationMs`), PII-safe audit logs (`FR-05`), server-side authorization (`EC-08`), AI failure fallback orchestration (`EC-07`), and non-blocking event emission (`EC-04`). | May import from `packages/shared` and invoke `apps/ai` only via explicit service/contract interfaces. |
| **`apps/web`** | Visitor chat/enquiry UI, clear display of grounded answers with citations and next steps, and lightweight internal lead/handoff review views (protected by server-side auth in `apps/api`). | May import from `packages/shared`. **Never** imports directly from `apps/api` or `apps/ai` internals; communicates exclusively over versioned API contracts. |
| **`tests/`** | Layered verification: `tests/unit` (routing, scoring, validation, idempotency, PII redaction rules), `tests/integration` (API boundary, persistence, retrieval/gating, event outbox, server-side auth checks), and `tests/e2e` (critical user journeys mapped 1:1 to `AC-01`–`AC-08`). | Imports public contracts/entrypoints per layer; enforces architectural boundary tests. |

---

## 4. End-to-End Data Flow

### Flow A: Visitor Conversation Turn (Synchronous Core + Non-Blocking Event Dispatch)
1. **Ingress & Correlation (`apps/web` -> `apps/api`)**: Visitor sends a message with `sessionId` (or starts a new session) and an `idempotencyKey`. `apps/api` assigns/propagates a `correlationId` and starts the `totalMs` timer.
2. **Boundary Validation & Idempotency Check (`apps/api`, `EC-05`, `EC-06`)**:
   - Validate payload against `packages/shared` schemas. Invalid/empty payloads return a structured `400` error immediately with PII-safe logging and zero state mutations or events.
   - Check `idempotencyKey` in the store. If already processed, return the cached prior response without re-running side effects or duplicating events.
3. **Classification & Approved Retrieval (`apps/api` -> `apps/ai`, `FR-01`, `FR-02`)**:
   - Invoke `apps/ai` classifier to detect/refine persona (`Buyer`, `Investor`, `Seller/Probate`, `Partner`, `General FAQ`), primary intent, and restricted-topic flags (legal/probate/binding price/availability). Record `classifyMs`.
   - When factual grounding is needed, invoke `apps/ai` retriever against the Approved Knowledge Store, filtering strictly to `approved === true` and non-expired documents (`expiresAt > now`). Record `retrieveOrGateMs`.
4. **Qualification Merge, Scoring & Policy Gate (`apps/api`, `FR-02`, `FR-03`, `FR-04`)**:
   - Merge newly extracted qualification signals (`intent`, `budget`, `area_or_type`, `timeline`, `contact`) into the session's lead record without overwriting confirmed values with empty ones.
   - Deterministically compute lead priority (`Hot`, `Warm`, `Nurture`) using business rules from `02-non-technical-design.md` (bypassing consumer buyer scoring for `Partner` and `Seller/Probate`).
   - Run the deterministic policy gate to choose exactly one routing action: `ANSWER_GROUNDED`, `QUALIFY_AND_CAPTURE`, `ESCALATE_TO_HUMAN`, or `SAFE_DEFLECTION`. Record `scoreMs`.
5. **Safe Response / Handoff Drafting & Fallback (`apps/api` / `apps/ai`, `EC-01`, `EC-02`, `EC-07`)**:
   - For `ANSWER_GROUNDED`, draft a concise response strictly grounded in the retrieved approved excerpts with explicit source citations and a practical next step.
   - For `ESCALATE_TO_HUMAN`, generate a structured handoff brief (visitor role, summary, captured signals, priority, escalation reason) and a clear visitor confirmation message.
   - If `apps/ai` or the LLM provider times out or errors (`EC-07`), catch the failure in `apps/api`, override to a safe deterministic fallback (`ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION`), and never fabricate a factual answer. Record `draftMs`.
6. **Persistence, Audit & Event Emission (`apps/api`, `FR-05`, `EC-04`)**:
   - Atomically persist updated session state, lead record, escalation brief (if any), idempotency record, and PII-safe audit + step-timing log (`classifyMs`, `retrieveOrGateMs`, `scoreMs`, `draftMs`, `totalMs`).
   - Enqueue/dispatch versioned events (`lead.qualified`, `query.escalated`, `viewing.requested`) with a unique `event_id` and `correlationId`. Webhook delivery failures are recorded in the outbox/retry log without failing the visitor's response (`EC-04`).

### Flow B: Authenticated Agent / Operations Review (`EC-08`)
1. Operator requests leads or escalation briefs via `apps/web`.
2. `apps/api` enforces server-side authentication and role authorization (`Agent` / `Admin`) before reading or mutating any internal record; unauthenticated/unauthorized calls receive `401`/`403` with zero data leakage.
3. Operator overrides (e.g., changing priority or resolving an escalation) persist to the lead/escalation store and write a PII-safe audit entry attributing the human override.

---

## 5. External Integrations & Webhook Contracts

| Integration | Direction | Auth / Verification | Idempotency | Failure Impact & Resilience |
| :--- | :--- | :--- | :--- | :--- |
| **External AI / LLM Provider** (via `apps/ai`) | Outbound (sync, bounded timeout) | Server-side API key from environment secrets (never exposed to `apps/web` or logs) | Request-level retry only on transient transport errors; no side effects in `apps/ai` | Caught in `apps/api` (`EC-07`); triggers safe fallback (`ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION`), logs `durationMs` + safe error code, never fabricates facts. |
| **Downstream Webhook Consumer** (e.g., `n8n` / CRM) | Outbound (async/non-blocking HTTP POST) | Shared HMAC signature header (e.g., `X-Nuvortiq-Signature`) or Bearer token from env secrets | Every payload carries a unique `event_id` and `schemaVersion` (`EC-06`) so consumers can deduplicate replays | Non-blocking (`EC-04`): failure/timeout/5xx marks outbox entry `FAILED_RETRYABLE` with retry count; core conversation, lead state, and user response remain unaffected. |
| **Approved Knowledge Store** (curated local/DB corpus in MVP) | Internal Read (sync) | Internal read-only access from `apps/ai`; write/publish restricted to Admin workflow | Read-only | Missing/expired docs or empty match cleanly resolves to `no_approved_evidence` (`EC-01`), triggering `SAFE_DEFLECTION` or `ESCALATE_TO_HUMAN`. |

---

## 6. Security, Privacy & PII Rules

- **Server-Side Authn / Authz (`EC-08`)**:
  - Public visitor endpoints accept only visitor-scoped chat/enquiry turns and return only the visitor's own turn response.
  - Internal operator/admin endpoints (`/leads`, `/escalations`, priority overrides) require server-side token/session verification and role checks in `apps/api`. Frontend route guards are UX-only and never trusted for security.
- **PII Classification & Redaction (`NFR-03`)**:
  - **Classified as PII**: Visitor `contact` (email, phone), free-text personal identifiers, and raw message payloads containing contact details.
  - **Storage & Logging Rule**: Raw contact details are persisted only in the designated Lead Store. All operational logs, timing logs, error logs, and routing audit logs MUST strip or tokenize PII (logging `sessionId`, `leadId`, `hasContact: true/false`, and masked/redacted previews if any) and NEVER log API keys, webhook secrets, or auth tokens.
- **Boundary Validation (`EC-05`)**:
  - All inbound HTTP requests, internal `apps/ai` structured outputs, and outbound webhook payloads are validated against `packages/shared` schemas.
- **Prompt-Injection & Grounding Safety (`EC-02`)**:
  - Untrusted visitor input is strictly separated from system instructions and approved document chunks.
  - `apps/ai` cannot directly trigger `ANSWER_GROUNDED` without verified approved citations or bypass `apps/api`'s deterministic policy gate for legal, probate, or binding price/availability requests.

---

## 7. Step-Timing & Observability Hooks

- **Correlation ID Propagation**: Every request generates or accepts a `correlationId` (UUID), propagated through `apps/api`, `apps/ai`, audit logs, and outbound webhook headers/payloads (`FR-05`).
- **Instrumented Steps (`durationMs`, `NFR-02`)**:
  - `classifyMs`: Role, intent, and restricted-topic classification.
  - `retrieveOrGateMs`: Approved document retrieval and freshness/approval filtering.
  - `scoreMs`: Qualification signal merge, priority scoring, and deterministic routing decision.
  - `draftMs`: Grounded answer or handoff brief generation (or deterministic fallback template).
  - `totalMs`: End-to-end turn processing time in `apps/api`.
- **Structured Audit & Decision Logging**:
  - Every turn writes a queryable, PII-safe record containing: `timestamp`, `correlationId`, `sessionId`, `detectedRole`, `detectedIntent`, `routingAction`, `leadPriority`, `citedDocIds`, `fallbackUsed`, `emittedEventIds`, and the `durationMs` breakdown.
- **Lightweight MVP Visibility**:
  - Structured JSON logs + queryable DB audit table (no heavy external APM like Datadog/Grafana in MVP, per `01-spec.md` §6). Enables tracking p95 `totalMs`, AI timeout/fallback rate (`EC-07`), escalation rate, and webhook delivery failure rate (`EC-04`).

---

## 8. Open Decisions to Confirm Before Stage 4 (LLD)

- [ ] **Tech Stack (`Q-04`)**: Confirm recommended MVP stack — **TypeScript monorepo** (`packages/shared` with Zod, `apps/api` Node/Express or Fastify, `apps/ai` TypeScript module with pluggable LLM provider adapter, `apps/web` React/Next.js, and SQLite/Postgres via lightweight store) — or specify an alternative (e.g., Python/FastAPI for `apps/ai`).
- [ ] **Latency Budget (`Q-04`)**: Confirm target p95 `totalMs` budget for `NFR-02` (e.g., `<= 2500ms` for LLM-assisted turns and `<= 300ms` for purely deterministic/fallback turns).
- [ ] **Stage 2 Sign-off**: Confirm whether [`02-non-technical-design.md`](./02-non-technical-design.md) (currently `In Review`) is also **Approved** alongside this HLD.
