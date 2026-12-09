# Low-Level Technical Design — LLD (Stage 4) — 001-grounded-real-estate-routing: Grounded Real Estate Q&A, Qualification & Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **Slug**: `grounded-real-estate-routing`
- **Owner**: Prashant Sahni (Nuvortiq)
- **References**: [`01-spec.md`](./01-spec.md) | [`02-non-technical-design.md`](./02-non-technical-design.md) | [`03-high-level-design.md`](./03-high-level-design.md)
- **Status**: `Approved`
- **Created**: `2026-12-09`
- **Approved By**: `Prashant Sahni (2026-12-09)`

---

## 1. Design Principles

- **Small, Single-Responsibility Functions (`NFR-01`):** Break logic into short, readable functions with shallow nesting and explicit inputs/outputs.
- **Backend Authority (`apps/api`):** Only backend services validate inputs, enforce idempotency, apply policy/grounding rules, decide routing actions, mutate state, enforce server-side authz, log timings/audits, and emit events.
- **Bounded AI Layer (`apps/ai`):** AI helpers classify persona/intent, retrieve/check approved sources, and draft replies/handoff briefs—never mutating database state, bypassing authz, or overriding policy gates.

---

## 2. Data Schemas & Models

### 2.1 Core Shared Contracts (`packages/shared`)
Keep contracts explicit and versioned (backed by Zod schemas in `packages/shared`) so `apps/web`, `apps/api`, and `apps/ai` share the exact same runtime validation and static types:

```ts
export type PersonaRole =
  | "BUYER"
  | "INVESTOR"
  | "SELLER_PROBATE"
  | "PARTNER_BROKER"
  | "GENERAL_FAQ";

export type RoutingAction =
  | "ANSWER_GROUNDED"
  | "QUALIFY_AND_CAPTURE"
  | "ESCALATE_TO_HUMAN"
  | "SAFE_DEFLECTION";

export type LeadPriority = "HOT" | "WARM" | "NURTURE";

export type EventName =
  | "lead.qualified"
  | "query.escalated"
  | "viewing.requested";

export interface QualificationSignals {
  intent?: "BUY" | "INVEST" | "SELL_PROBATE" | "RENT" | "PARTNER";
  budgetRange?: string;
  areaOrType?: string;
  timeline?: string;
  contactProvided?: boolean;
}

export interface StepTimingsMs {
  validateAndDedupeMs: number;
  classifyMs: number;
  retrieveAndGateMs: number;
  scoreAndRouteMs: number;
  draftMs: number;
  persistAndEmitMs: number;
  totalMs: number;
}

export interface TurnRequest {
  sessionId: string;
  idempotencyKey: string;
  message: string;
  channel: "WEB_CHAT" | "WHATSAPP" | "FORM";
}

export interface TurnResponse {
  sessionId: string;
  action: RoutingAction;
  priority: LeadPriority;
  replyText: string;
  citations: { sourceId: string; title: string }[];
  handoffRequired: boolean;
  timingsMs: StepTimingsMs;
}

export interface ApprovedSourceDoc {
  sourceId: string;
  title: string;
  content: string;
  approved: boolean;
  expiresAt: string; // ISO-8601 UTC
  tags: string[];
}

export interface HandoffBrief {
  escalationId: string;
  sessionId: string;
  role: PersonaRole;
  priority: LeadPriority;
  reason: string;
  summary: string;
  capturedSignals: QualificationSignals;
  latestMessageContext: string; // PII-redacted snippet of latest visitor message
  createdAt: string;
}

export type EventDeliveryStatus =
  | "PENDING"
  | "DELIVERED"
  | "FAILED_RETRYABLE"
  | "DEAD_LETTER";

export interface EventDeliveryRecord {
  eventId: string; // Matches VersionedEventEnvelope.event_id (UUIDv4)
  eventName: EventName;
  deliveryStatus: EventDeliveryStatus;
  attemptCount: number;
  lastErrorCode?: string;
  nextRetryAt?: string; // ISO-8601 UTC
}

export interface VersionedEventEnvelope<TPayload = Record<string, unknown>> {
  event_id: string; // UUIDv4 (stored as eventId in turn/event logs)
  eventName: EventName;
  schemaVersion: "1.0";
  correlationId: string;
  occurredAt: string; // ISO-8601 UTC
  sessionId: string;
  payload: TPayload; // PII-safe; raw contact stays in Lead Store
}

export interface ApiErrorResponse {
  error: {
    code:
      | "VALIDATION_ERROR"
      | "UNAUTHORIZED"
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "INTERNAL_ERROR";
    message: string;
    correlationId: string;
    details?: { field: string; issue: string }[];
  };
}
```

### 2.2 Persistence Schema (`apps/api` Store)
MVP uses a clean repository interface backed by a lightweight relational store (SQLite/Postgres) or in-memory test adapter:

| Table | Key Fields | Constraints / Index | PII? | Notes |
| :--- | :--- | :--- | :---: | :--- |
| `sessions` | `session_id` (PK), `channel`, `role`, `turn_count`, `status`, `created_at`, `updated_at` | PK `session_id`; idx `updated_at` | No | Tracks active conversation role and lifecycle state. |
| `leads` | `lead_id` (PK), `session_id` (FK, UNIQUE), `intent`, `budget_range`, `area_or_type`, `timeline`, `contact_value` (encrypted/isolated), `contact_provided` (bool), `priority`, `priority_override_by`, `updated_at` | PK `lead_id`; unique `session_id`; idx `priority` | **Yes** (`contact_value`) | Only table storing raw visitor contact; never logged to operational/audit logs (`NFR-03`). |
| `escalations` | `escalation_id` (PK), `session_id` (FK), `role`, `priority`, `reason`, `summary`, `captured_signals_json`, `latest_message_context`, `status` (`OPEN` / `CLAIMED` / `RESOLVED`), `assigned_to`, `created_at`, `updated_at` | PK `escalation_id`; idx `(status, priority)` | No | Stores a structured, PII-safe `handoffBrief` on every `ESCALATE_TO_HUMAN` turn so authorized Agents have immediate context without reading raw logs (`EC-08`). |
| `idempotency_keys` | `idempotency_key` (PK), `session_id`, `request_hash`, `response_json`, `created_at` | PK `idempotency_key`; idx `session_id` | No | Enforces `EC-06` replay safety; stores cached `TurnResponse`. |
| `event_outbox` | `event_id` (PK), `event_name`, `schema_version`, `correlation_id`, `session_id`, `payload_json`, `delivery_status` (`PENDING` / `DELIVERED` / `FAILED_RETRYABLE` / `DEAD_LETTER`), `attempt_count`, `last_error_code`, `next_retry_at`, `created_at` | PK `event_id`; idx `(delivery_status, next_retry_at)` | No | Stores `eventId` and delivery/retry status (`EventDeliveryRecord`) so downstream retries (`EC-04`, `EC-06`) never duplicate actions. |
| `audit_logs` | `audit_id` (PK), `correlation_id`, `session_id`, `event_type`, `actor`, `role`, `action`, `priority`, `rule_id`, `cited_source_ids_json`, `emitted_events_json`, `fallback_used`, `timings_json`, `created_at` | PK `audit_id`; idx `correlation_id`, `session_id` | No | Strictly PII-free turn/event trail recording `eventId` + `deliveryStatus` alongside routing decisions and `durationMs` (`FR-05`, `NFR-02`, `NFR-03`). |
| `approved_documents` | `source_id` (PK), `title`, `content`, `approved` (bool), `expires_at`, `tags_json`, `updated_at` | PK `source_id`; idx `(approved, expires_at)` | No | Curated real estate knowledge corpus queried read-only by `apps/ai`. |

---

## 3. API Request / Response Contracts (`apps/api`)

### 3.1 `POST /api/v1/turns` — Process Visitor Conversation Turn
- **Auth / Scope**: Public visitor scope (`apps/web` chat/enquiry client).
- **Headers**:
  - `Content-Type: application/json`
  - `x-correlation-id` (optional UUID; generated by `apps/api` if absent and echoed in response header)
- **Request Body**: `TurnRequest` (validated via `TurnRequestSchema` in `packages/shared`; `message` trimmed, non-empty, max 2000 chars; `sessionId` and `idempotencyKey` non-empty).
- **Success Response (`200 OK`)**: `TurnResponse` JSON.
  - On idempotent replay (`EC-06`): returns `200 OK` with the previously persisted `TurnResponse` and header `x-idempotent-replay: true` (zero duplicate DB mutations or emitted events).
- **Error Responses**:
  - `400 VALIDATION_ERROR`: Missing/empty/malformed fields (`EC-05`). Zero state changes, zero events emitted.
  - `500 INTERNAL_ERROR`: Unexpected unhandled failure with `correlationId` and user-safe message (no stack traces or PII).

### 3.2 `GET /api/v1/operator/escalations` & `GET /api/v1/operator/leads`
- **Auth / Scope**: **Server-side authenticated operator/admin only** (`Authorization: Bearer <token>`, verified by `assertOperatorAuth` middleware in `apps/api` for role `AGENT` or `ADMIN`, enforcing `EC-08`).
- **Query Params**: Optional `status` (`OPEN` | `CLAIMED` | `RESOLVED`) and `priority` (`HOT` | `WARM` | `NURTURE`).
- **Success Response (`200 OK`)**: `{ items: HandoffBrief[] | LeadSummary[], correlationId: string }`.
- **Error Responses**:
  - `401 UNAUTHORIZED`: Missing or invalid token.
  - `403 FORBIDDEN`: Authenticated user lacks `AGENT` / `ADMIN` role.

### 3.3 `PATCH /api/v1/operator/escalations/:escalationId`
- **Auth / Scope**: Server-side authenticated `AGENT` or `ADMIN` (`EC-08`).
- **Request Body**: `{ status?: "CLAIMED" | "RESOLVED", priorityOverride?: LeadPriority, note?: string }`.
- **Success Response (`200 OK`)**: Updated `HandoffBrief` + audit entry `operator.override_recorded`.
- **Error Responses**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`.

---

## 4. State Machines & Lifecycle Transitions

### 4.1 Session & Lead Lifecycle
```mermaid
stateDiagram-v2
    [*] --> New
    New --> Active: valid_turn
    Active --> Active: answer_or_qualify
    Active --> Qualified: priority_warm_or_hot
    Qualified --> Escalated: hitl_or_viewing_trigger
    Active --> Escalated: restricted_or_complex_or_fallback
    Escalated --> Resolved: operator_resolves
    Qualified --> Resolved: operator_resolves
```

| Current State | Trigger | Guard Condition | Next State | Side Effects / Audit Event |
| :--- | :--- | :--- | :--- | :--- |
| `New` | `valid_turn` | `TurnRequestSchema` valid, not a replay | `Active` | Create `sessions` row; log `decision.routed` |
| `Active` | `answer_or_qualify` | `ANSWER_GROUNDED` or `QUALIFY_AND_CAPTURE` (`NURTURE`) | `Active` | Merge signals; log `decision.routed` |
| `Active` | `priority_warm_or_hot` | Lead reaches `WARM` or `HOT` for first time (or upgrades) | `Qualified` | Persist lead; enqueue `lead.qualified` event |
| `Active` / `Qualified` | `restricted_or_complex_or_fallback` | `EC-01`, `EC-02`, `EC-07`, `SELLER_PROBATE`, `PARTNER_BROKER`, or explicit human request | `Escalated` | Create `escalations` brief; enqueue `query.escalated` |
| `Active` / `Qualified` | `viewing_requested` | Visitor requests a property viewing | `Escalated` | Create brief/task; enqueue `viewing.requested` |
| `Escalated` / `Qualified` | `operator_resolves` | Authenticated `AGENT`/`ADMIN` (`EC-08`) | `Resolved` | Update status; log `operator.override_recorded` |

---

## 5. Module Interfaces & AI Contracts

### 5.1 `packages/shared`
- Exports all TypeScript interfaces/enums above, matching Zod schemas (`TurnRequestSchema`, `TurnResponseSchema`, `OperatorPatchSchema`, `VersionedEventEnvelopeSchema`), and a pure `redactPii(input)` utility that masks emails and phone numbers before logging.

### 5.2 `apps/ai` (Strictly Bounded, Read-Only Helpers)
```ts
export interface ClassificationResult {
  role: PersonaRole;
  intent: "FAQ" | "BUY" | "INVEST" | "SELL_PROBATE" | "PARTNER" | "VIEWING" | "UNCLEAR";
  restrictedTopic: "NONE" | "LEGAL_PROBATE" | "UNVERIFIED_PRICE_AVAILABILITY";
  extractedSignals: QualificationSignals & { rawContact?: string };
  confidence: number; // 0..1
}

export interface RetrievalResult {
  status: "GROUNDED" | "NO_APPROVED_EVIDENCE";
  citations: { sourceId: string; title: string; excerpt: string }[];
}

export interface AiService {
  classifyTurn(input: {
    message: string;
    priorRole?: PersonaRole;
    priorSignals?: QualificationSignals;
    correlationId: string;
  }): Promise<ClassificationResult>;

  retrieveApprovedSources(input: {
    query: string;
    nowIso: string;
    correlationId: string;
  }): Promise<RetrievalResult>;

  draftReply(input: {
    action: RoutingAction;
    role: PersonaRole;
    message: string;
    citations: { sourceId: string; title: string; excerpt: string }[];
    missingFields: string[];
    correlationId: string;
  }): Promise<{ replyText: string; handoffSummary?: string }>;
}
```
- **Grounding & Freshness Invariant**: `retrieveApprovedSources` filters strictly to `approved === true && new Date(expiresAt) > new Date(nowIso)`. If zero documents pass, it returns `status: "NO_APPROVED_EVIDENCE"`.
- **Policy Invariant**: `apps/ai` never chooses the final `RoutingAction`; `apps/api` always makes the deterministic routing decision.

### 5.3 `apps/api` (Small, Single-Responsibility Orchestration)
- `validateAndDedupe(req, store)`: Validates `TurnRequestSchema` (`EC-05`) and checks `idempotency_keys` (`EC-06`).
- `mergeQualificationSignals(existing, incoming)`: Non-destructively merges non-empty signals; isolates `rawContact` into `leads.contact_value` and sets `contactProvided: true`.
- `scoreLeadPriority(role, signals, intent)`: Deterministic scoring:
  - `HOT`: (`BUY`/`INVEST`) with near-term timeline (`<= 3 months`) AND (`budgetRange` OR `areaOrType`) AND `contactProvided`, OR explicit `VIEWING` request with `contactProvided`.
  - `WARM`: (`BUY`/`INVEST`) with at least 2 of (`budgetRange`, `areaOrType`, `timeline`, `contactProvided`).
  - `NURTURE`: Default for early browsing, `GENERAL_FAQ`, or insufficient signals.
- `decideRoute(classification, retrieval, signals)`: Deterministic policy gate (`DR-01`–`DR-04`):
  1. If `restrictedTopic !== "NONE"` OR `role === "SELLER_PROBATE"` OR `role === "PARTNER_BROKER"` OR `intent === "VIEWING"` -> `ESCALATE_TO_HUMAN`.
  2. Else if `retrieval.status === "GROUNDED"` -> `ANSWER_GROUNDED`.
  3. Else if `intent === "FAQ"` and `retrieval.status === "NO_APPROVED_EVIDENCE"` -> `SAFE_DEFLECTION`.
  4. Else if `role === "BUYER" || role === "INVESTOR"` and key fields are missing -> `QUALIFY_AND_CAPTURE`.
  5. Else -> `SAFE_DEFLECTION`.
- `persistAndEmit(turnContext, store, webhookDispatcher)`: Atomically persists session, lead, structured `handoffBrief` (on `ESCALATE_TO_HUMAN` turns with role, captured signals, reason, and PII-redacted latest message context), idempotency record, audit log (with `eventId` and `deliveryStatus`), and outbox events; triggers non-blocking webhook dispatch and updates delivery/retry status (`EC-04`, `EC-06`).
- `assertOperatorAuth(req)`: Verifies Bearer token and `AGENT`/`ADMIN` role server-side (`EC-08`).

### 5.4 `apps/web`
- `apiClient.ts`: Typed HTTP client calling `/api/v1/turns` and `/api/v1/operator/*` using DTOs from `packages/shared`.
- `ChatWidget`: Renders visitor messages, grounded answers with citation badges, next steps, and safe handoff notices; generates a stable `idempotencyKey` per user send attempt.
- `OperatorQueueView`: Displays escalations and qualified leads (requires operator auth token; handles `401`/`403` cleanly).

---

## 6. Error, Timeout & Fallback Modes

| Failure Point | Timeout | Retry Policy | Fallback Behavior | User-Safe Message | Mapped `EC-*` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Request boundary validation (`apps/api`) | N/A | None | Reject `400 VALIDATION_ERROR`; zero DB writes or events | Clear field validation message | `EC-05` |
| Duplicate / replayed turn (`apps/api`) | N/A | None | Return cached `TurnResponse` (`x-idempotent-replay: true`) | Same prior safe reply | `EC-06` |
| Missing or expired approved docs (`apps/ai` -> `apps/api`) | `500ms` (local/DB read) | None | Deterministic `SAFE_DEFLECTION` or `ESCALATE_TO_HUMAN` | "I don't have verified information on that—let me connect you with a specialist." | `EC-01` |
| Restricted legal/probate/price commitment (`apps/api`) | N/A (deterministic) | None | Force `ESCALATE_TO_HUMAN` with handoff brief | "A specialist will review this directly so you get accurate guidance." | `EC-02` |
| AI/LLM provider timeout, 429, or 5xx (`apps/ai`) | `4000ms` per LLM call (hard cap) | 1 fast retry (`250ms` jitter) on network/5xx only | Catch in `apps/api` -> deterministic `ESCALATE_TO_HUMAN` (or `SAFE_DEFLECTION` for casual FAQ); `fallbackUsed: true`; never fabricate facts | "Our assistant is taking longer than expected. I've passed your enquiry to our team so a specialist can help you directly." | `EC-07` |
| Downstream webhook (`n8n`) failure/timeout (`apps/api`) | `3000ms` per attempt | Async exponential backoff in outbox (`3` retries: `10s`, `60s`, `300s`) | Mark outbox `FAILED_RETRYABLE` (then `DEAD_LETTER`); core session, lead, and `TurnResponse` remain unaffected | No error shown to visitor; turn succeeds normally | `EC-04` |
| Unauthorized operator access (`apps/api`) | N/A | None | Reject `401` / `403`; log safe `auth.denied` audit record | "Access denied." | `EC-08` |

---

## 7. Per-Step Latency (`durationMs`) & Audit / Decision Logging

### 7.1 Step-Timing Instrumentation (`StepTimingsMs`)
Every turn in `POST /api/v1/turns` measures each step using monotonic high-resolution timers (`performance.now()`) and records both in the structured log and in `TurnResponse.timingsMs`:

| Field in `StepTimingsMs` | Layer | What It Measures |
| :--- | :--- | :--- |
| `validateAndDedupeMs` | `apps/api` | Zod schema validation (`EC-05`) + idempotency key lookup (`EC-06`) |
| `classifyMs` | `apps/ai` (timed by `apps/api`) | Persona/role, intent, restricted-topic, and signal extraction |
| `retrieveAndGateMs` | `apps/ai` + `apps/api` | Approved & non-expired source retrieval + freshness/evidence gate |
| `scoreAndRouteMs` | `apps/api` | Qualification merge, `HOT`/`WARM`/`NURTURE` scoring, and deterministic `RoutingAction` |
| `draftMs` | `apps/ai` / `apps/api` | Grounded reply or handoff brief drafting (or deterministic fallback template on `EC-07`) |
| `persistAndEmitMs` | `apps/api` | Atomic store persistence, audit log write, and outbox event enqueue |
| `totalMs` | `apps/api` | End-to-end turn latency |

### 7.2 Structured Audit & Decision Events (Strictly PII-Free)
All log lines and `audit_logs` records pass through `redactPii()` and **must never** contain `contact_value`, raw phone/email strings, API keys, or webhook secrets:

| Event Type | Trigger | Required Fields |
| :--- | :--- | :--- |
| `decision.routed` | Every processed turn | `auditId`, `correlationId`, `sessionId`, `role`, `action`, `priority`, `ruleId`, `citedSourceIds`, `emittedEvents` (`[{ eventId, eventName, deliveryStatus }]`), `fallbackUsed`, `errorCode?`, `timingsMs`, `timestamp` |
| `event.enqueued` | `lead.qualified`, `query.escalated`, or `viewing.requested` | `auditId`, `correlationId`, `sessionId`, `eventId`, `eventName`, `schemaVersion`, `deliveryStatus`, `attemptCount`, `timestamp` |
| `webhook.delivery_failed` | Downstream consumer timeout/5xx (`EC-04`) | `auditId`, `correlationId`, `eventId`, `deliveryStatus`, `attemptCount`, `httpStatusOrErrorCode`, `nextRetryAt`, `durationMs`, `timestamp` |
| `operator.override_recorded` | Agent updates status or priority | `auditId`, `correlationId`, `actorId`, `escalationId`, `previousState`, `nextState`, `timestamp` |
| `auth.denied` | Unauthorized operator request (`EC-08`) | `auditId`, `correlationId`, `path`, `reason`, `timestamp` |
