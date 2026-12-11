# Implementation Plan (Stage 5) — 001-grounded-real-estate-routing: Grounded Real Estate Q&A, Qualification & Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **Slug**: `grounded-real-estate-routing`
- **Owner**: Prashant Sahni (Nuvortiq)
- **References**: [`01-spec.md`](./01-spec.md) | [`02-non-technical-design.md`](./02-non-technical-design.md) | [`03-high-level-design.md`](./03-high-level-design.md) | [`04-low-level-design.md`](./04-low-level-design.md)
- **Status**: `In Review`
- **Created**: `2026-12-09`
- **Updated**: `2026-12-11`

---

## 1. Execution Order & Strategy

Implementation follows a strict **bottom-up, backend-authority-first** sequence so each layer compiles, enforces monorepo boundaries (`AGENTS.md` §2), and verifies cleanly before the next layer builds on it:

1. **Phase 1 — Shared Contracts & Types (`packages/shared`)**: TypeScript monorepo bootstrap, domain types/enums (`PersonaRole`, `RoutingAction`, `LeadPriority`, `QualificationSignals`, `StepTimingsMs`, `TurnRequest`, `TurnResponse`, `HandoffBrief` / `handoffBrief`, and versioned domain events `lead.qualified`, `query.escalated`, `viewing.requested`), Zod runtime schemas, and pure `redactPii()`. Zero imports from `apps/*`.
2. **Phase 2 — Validation, Idempotency & Operator Auth (`apps/api`)**: Boundary request validation (`validateTurnRequest`), atomic idempotency lock/replay (`acquireIdempotencyLock` keyed by `idempotencyKey` + `sessionId`), `x-correlation-id` propagation, and server-side RBAC (`authorizeOperatorAccess`).
3. **Phase 3 — Advisory AI Layer (`apps/ai`)**: Read-only advisory helpers (`classifyTurn`, `retrieveApprovedSources` using Postgres full-text/metadata retrieval strictly filtered to `approved === true && expiresAt > nowIso`, and `draftResponse`) with explicit timeouts (`4000ms` LLM / `500ms` retrieval), single transient retry, and safe error codes. Advisory only—never mutates DB state or chooses final `RoutingAction`.
4. **Phase 4 — Policy Gate, Lead Scoring & Deterministic Routing (`apps/api`)**: Backend-authoritative `evaluatePolicyAndGrounding`, non-destructive qualification signal merge + `scoreLeadPriority` (`HOT`/`WARM`/`NURTURE`), and deterministic `decideRoutingAction` (`ESCALATE_TO_HUMAN` -> `SAFE_DEFLECTION` -> `ANSWER_GROUNDED` -> `QUALIFY_AND_CAPTURE`) including AI timeout/error fallback (`EC-07`).
5. **Phase 5 — Turn & Operator Endpoints, Persistence, Telemetry & Events (`apps/api`)**: Postgres + in-memory `Store` repository (`sessions`, `leads`, `escalations`, `idempotency_keys`, `event_outbox`, `audit_logs`, `approved_documents`), `POST /api/v1/turns` orchestrator recording `StepTimingsMs` (`performance.now()`) and PII-redacted audit logs, non-blocking versioned event emission (`eventId` + delivery/retry status), and protected operator routes.
6. **Phase 6 — Unit & Integration Tests (`tests/`)**: Automated unit and integration suites covering idempotent replays, AI timeouts/errors, expired/missing evidence, legal/probate escalations, lead scoring, PII redaction, operator auth, and monorepo layer boundaries.

> **Scope Note (`apps/web`)**: This plan delivers and verifies the complete shared, advisory AI, and backend authority core (`packages/shared`, `apps/ai`, `apps/api`, `tests/`). The thin `apps/web` client (`apiClient.ts`, `ChatWidget`, `OperatorQueueView` from LLD §5.4) will follow once the backend contracts and guardrails pass Stage 6 verification.

---

## 2. Ordered Atomic Tasks (`T-*`)

| Task ID | Phase / Layer | Atomic Task Description | Mapped `FR-*` / `NFR-*` / `EC-*` / `AC-*` | Depends On | Verification Check |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `T-01` | 1 · `shared` | Bootstrap TypeScript workspace (`package.json`, `tsconfig.base.json`, `vitest.config.ts`) and export core types/enums (`PersonaRole`, `RoutingAction`, `LeadPriority`, `EventName`, `QualificationSignals`, `StepTimingsMs`, `TurnRequest`, `TurnResponse`, `ApprovedSourceDoc`, `HandoffBrief`, `EventDeliveryStatus`, `EventDeliveryRecord`, `VersionedEventEnvelope`, `ApiErrorResponse`). | `FR-01`–`FR-05`, `NFR-01` | None | `npm run typecheck --workspace=packages/shared` passes with 0 errors |
| `T-02` | 1 · `shared` | Implement Zod runtime schemas (`TurnRequestSchema`, `TurnResponseSchema`, `HandoffBriefSchema`, `OperatorPatchSchema`, `VersionedEventEnvelopeSchema`, `EventDeliveryRecordSchema`) and pure `redactPii()` utility masking emails, phone numbers, and secrets. | `FR-05`, `NFR-03`, `EC-05`, `AC-04`, `AC-05` | `T-01` | `npm test -- tests/unit/shared.test.ts` passes |
| `T-03` | 2 · `api` | Implement `validateTurnRequest` (Zod boundary validation returning `400 VALIDATION_ERROR` with `correlationId` and zero mutations) and `acquireIdempotencyLock` (`idempotencyKey` + `sessionId` atomic lock/replay returning cached `TurnResponse` with `x-idempotent-replay: true`). | `EC-05`, `EC-06`, `AC-05`, `AC-06` | `T-02`, `T-10` *(interface)* | `npm test -- tests/unit/api-boundary.test.ts` passes |
| `T-04` | 2 · `api` | Implement server-side `authorizeOperatorAccess` middleware verifying Bearer token and `AGENT`/`ADMIN` role, rejecting `401 UNAUTHORIZED` / `403 FORBIDDEN`, and writing PII-safe `auth.denied` audit entries. | `NFR-03`, `EC-08`, `AC-08` | `T-02` | `npm test -- tests/unit/operator-auth.test.ts` passes |
| `T-05` | 3 · `ai` | Define `AiService` contract (`ClassificationResult`, `RetrievalResult`, safe `AiErrorCode`) and timeout/retry guard (`4000ms` LLM cap with 1 retry at `250ms` jitter on network/5xx only; `500ms` retrieval cap) with pluggable provider adapter interface. | `FR-01`, `FR-02`, `NFR-01`, `NFR-02`, `EC-07`, `AC-07` | `T-01`, `T-02` | `npm test -- tests/unit/ai-timeout.test.ts` passes |
| `T-06` | 3 · `ai` | Implement advisory `classifyTurn` (persona role, intent, `restrictedTopic`, signal extraction) and read-only `retrieveApprovedSources` backed by Postgres full-text/metadata retrieval (`to_tsvector` / `plainto_tsquery` + `tags_json`) strictly enforcing `approved === true && expiresAt > nowIso` (returning `NO_APPROVED_EVIDENCE` when empty). | `FR-01`, `FR-02`, `EC-01`, `EC-02`, `AC-01`, `AC-02` | `T-05` | `npm test -- tests/unit/ai-grounding.test.ts` passes |
| `T-07` | 3 · `ai` | Implement constrained `draftResponse` producing grounded answers with explicit citations, focused clarifying prompts, and PII-safe `handoffSummary` strings with explicit timeout and safe error codes—never selecting `RoutingAction`. | `FR-02`, `FR-03`, `FR-04`, `EC-03`, `EC-07`, `AC-01`, `AC-03`, `AC-07` | `T-05` | `npm test -- tests/unit/ai-draft.test.ts` passes |
| `T-08` | 4 · `api` | Implement `evaluatePolicyAndGrounding` (validating restricted topics, freshness/approval evidence, and AI error/fallback flags) and `mergeQualificationSignals` + deterministic `scoreLeadPriority` (`HOT`/`WARM`/`NURTURE`, isolating `rawContact` to `leads.contact_value` and skipping consumer buyer scoring for `SELLER_PROBATE` and `PARTNER_BROKER`). | `FR-02`, `FR-03`, `NFR-03`, `EC-01`, `EC-02`, `EC-03`, `AC-02`, `AC-03` | `T-01`, `T-02` | `npm test -- tests/unit/scoring.test.ts` passes |
| `T-09` | 4 · `api` | Implement deterministic `decideRoutingAction` with strict precedence (`ESCALATE_TO_HUMAN` -> `SAFE_DEFLECTION` -> `ANSWER_GROUNDED` -> `QUALIFY_AND_CAPTURE`), explicit `ruleId` attribution, and deterministic AI timeout/error fallback (`EC-07`, `fallbackUsed: true`). | `FR-02`, `FR-04`, `EC-01`, `EC-02`, `EC-03`, `EC-07`, `AC-01`, `AC-02`, `AC-03`, `AC-07` | `T-08` | `npm test -- tests/unit/routing-gate.test.ts` passes |
| `T-10` | 5 · `api` | Implement `Store` repository interface plus Postgres (`postgresStore.ts`, including full-text search index on `approved_documents`) and in-memory (`memoryStore.ts`) adapters for `sessions`, `leads`, `escalations`, `idempotency_keys`, `event_outbox`, `audit_logs`, and `approved_documents` with atomic turn transaction support. | `FR-03`, `FR-05`, `NFR-03`, `EC-04`, `EC-06`, `AC-04`, `AC-06` | `T-01`, `T-02` | `npm test -- tests/unit/store.test.ts` passes |
| `T-11` | 5 · `api` | Implement `persistAndEmit` and non-blocking webhook dispatcher emitting `VersionedEventEnvelope` (`lead.qualified`, `query.escalated`, `viewing.requested`, `schemaVersion: "1.0"`, UUIDv4 `event_id`, `3000ms` timeout, outbox retry tracking `10s`/`60s`/`300s` -> `FAILED_RETRYABLE` / `DEAD_LETTER`) and logging `event.enqueued` / `webhook.delivery_failed`. | `FR-05`, `NFR-03`, `EC-04`, `EC-06`, `AC-04`, `AC-06` | `T-10` | `npm test -- tests/unit/event-outbox.test.ts` passes |
| `T-12` | 5 · `api` | Wire `POST /api/v1/turns` HTTP handler & turn orchestrator saving session/lead state, creating PII-safe `handoffBrief` on `ESCALATE_TO_HUMAN`, recording monotonic `StepTimingsMs` (`performance.now()`) and PII-redacted `decision.routed` audit logs (with `emittedEvents`: `eventId` + `deliveryStatus`), and returning safe errors. | `FR-01`–`FR-05`, `NFR-02`, `NFR-03`, `EC-01`–`EC-07`, `AC-01`–`AC-07` | `T-03`, `T-06`, `T-07`, `T-09`, `T-11` | `npm test -- tests/integration/turns.integration.test.ts` passes |
| `T-13` | 5 · `api` | Implement protected operator endpoints (`GET /api/v1/operator/escalations`, `GET /api/v1/operator/leads`, `PATCH /api/v1/operator/escalations/:escalationId`) gated by `authorizeOperatorAccess` and recording `operator.override_recorded` audit logs. | `NFR-03`, `EC-08`, `AC-08` | `T-04`, `T-10` | `npm test -- tests/integration/operator.integration.test.ts` passes |
| `T-14` | 6 · `tests` | Complete unit test coverage for all guardrails (schemas, `redactPii`, `validateTurnRequest`, `acquireIdempotencyLock`, `authorizeOperatorAccess`, `evaluatePolicyAndGrounding`, `scoreLeadPriority`, `decideRoutingAction`, freshness filter, AI timeouts/errors) plus automated monorepo import-boundary check (`NFR-01`). | `NFR-01`, `NFR-03`, `EC-01`–`EC-08` | `T-01`–`T-13` | `npm run test:unit` passes 100% |
| `T-15` | 6 · `tests` | Complete integration test suite verifying `AC-01`–`AC-08` and `EC-01`–`EC-08` over HTTP (idempotent replays, AI timeouts/errors, expired/missing evidence, legal/probate escalations, multi-turn lead scoring, `StepTimingsMs` + PII redaction, webhook fault injection, and `401`/`403` operator auth). | `AC-01`–`AC-08`, `EC-01`–`EC-08`, `NFR-02`, `NFR-03` | `T-12`, `T-13` | `npm run test:integration` passes 100% |

---

## 3. File-by-File Change List

| Action | Layer | File Path | Purpose |
| :--- | :--- | :--- | :--- |
| Create | `root` | `package.json` | Monorepo workspaces (`packages/*`, `apps/*`), shared scripts (`typecheck`, `test:unit`, `test:integration`, `test`) |
| Create | `root` | `tsconfig.base.json` | Strict TypeScript compiler config and workspace path aliases |
| Create | `root` | `vitest.config.ts` | Unified Vitest configuration for unit and integration suites |
| Create | `shared` | `packages/shared/package.json` | Package manifest for `@nuvortiq/shared` (zero `apps/*` dependencies) |
| Create | `shared` | `packages/shared/src/types.ts` | Core domain types, enums, `QualificationSignals`, `StepTimingsMs`, `TurnRequest`, `TurnResponse`, `HandoffBrief`, `EventDeliveryRecord`, `VersionedEventEnvelope`, `ApiErrorResponse` |
| Create | `shared` | `packages/shared/src/schemas.ts` | Zod schemas (`TurnRequestSchema`, `TurnResponseSchema`, `HandoffBriefSchema`, `OperatorPatchSchema`, `VersionedEventEnvelopeSchema`) |
| Create | `shared` | `packages/shared/src/redact.ts` | Pure `redactPii()` utility masking emails, phone numbers, and secrets |
| Create | `shared` | `packages/shared/src/index.ts` | Public barrel export for `@nuvortiq/shared` |
| Create | `ai` | `apps/ai/package.json` | Package manifest for `@nuvortiq/ai` (depends only on `@nuvortiq/shared`) |
| Create | `ai` | `apps/ai/src/contracts.ts` | `AiService`, `ClassificationResult`, `RetrievalResult`, `AiErrorCode`, and `LlmProviderAdapter` / `DocumentSearchReader` interfaces |
| Create | `ai` | `apps/ai/src/timeout.ts` | Bounded timeout (`4000ms` / `500ms`), single transient retry (`250ms` jitter), and safe error code mapping |
| Create | `ai` | `apps/ai/src/classify.ts` | Advisory `classifyTurn` helper with structured output validation |
| Create | `ai` | `apps/ai/src/retrieve.ts` | Read-only `retrieveApprovedSources` backed by Postgres full-text/metadata search enforcing `approved === true && expiresAt > nowIso` |
| Create | `ai` | `apps/ai/src/draft.ts` | Constrained `draftResponse` helper for grounded responses, clarifying prompts, and PII-safe handoff summaries |
| Create | `ai` | `apps/ai/src/index.ts` | Public `createAiService()` factory and contract exports |
| Create | `api` | `apps/api/package.json` | Package manifest for `@nuvortiq/api` (depends on `@nuvortiq/shared` and `@nuvortiq/ai` public interface) |
| Create | `api` | `apps/api/src/store/types.ts` | `Store` repository interface and persistence record types matching LLD §2.2 |
| Create | `api` | `apps/api/src/store/memoryStore.ts` | Atomic in-memory `Store` adapter (with full-text/tag query parity) for fast deterministic unit/integration tests |
| Create | `api` | `apps/api/src/store/postgresStore.ts` | Postgres `Store` adapter with DDL, `tsvector` GIN index on `approved_documents`, and transactional turn commits |
| Create | `api` | `apps/api/src/middleware/validateTurnRequest.ts` | Boundary Zod validation (`EC-05`) and `x-correlation-id` propagation |
| Create | `api` | `apps/api/src/middleware/idempotency.ts` | `acquireIdempotencyLock` (`idempotencyKey` + `sessionId`) and cached replay response (`EC-06`) |
| Create | `api` | `apps/api/src/middleware/operatorAuth.ts` | Server-side `authorizeOperatorAccess` Bearer token + `AGENT`/`ADMIN` RBAC guard (`EC-08`) |
| Create | `api` | `apps/api/src/domain/scoring.ts` | `mergeQualificationSignals` (contact isolation) and deterministic `scoreLeadPriority` (`HOT`/`WARM`/`NURTURE`) |
| Create | `api` | `apps/api/src/domain/policyAndRouting.ts` | `evaluatePolicyAndGrounding` and deterministic `decideRoutingAction` (`ESCALATE_TO_HUMAN` -> `SAFE_DEFLECTION` -> `ANSWER_GROUNDED` -> `QUALIFY_AND_CAPTURE`) + AI fallback (`EC-07`) |
| Create | `api` | `apps/api/src/events/outboxDispatcher.ts` | `persistAndEmit`, `VersionedEventEnvelope` builder, `3000ms` webhook delivery, and retry backoff (`10s`/`60s`/`300s`) |
| Create | `api` | `apps/api/src/observability/auditLogger.ts` | Monotonic step-timer helper (`StepTimingsMs`) and PII-redacted structured audit logger |
| Create | `api` | `apps/api/src/routes/turns.ts` | `POST /api/v1/turns` orchestrator wiring all 6 timed steps, `HandoffBrief` creation, and safe error handling |
| Create | `api` | `apps/api/src/routes/operator.ts` | Protected `GET /api/v1/operator/escalations`, `GET /api/v1/operator/leads`, and `PATCH /api/v1/operator/escalations/:escalationId` |
| Create | `api` | `apps/api/src/app.ts` | HTTP server/app factory wiring routes, middleware, `Store`, `AiService`, and `WebhookDispatcher` |
| Create | `tests` | `tests/unit/shared.test.ts` | Unit tests for Zod schemas, versioned event contracts, and `redactPii()` |
| Create | `tests/unit` | `tests/unit/api-boundary.test.ts` | Unit tests for `validateTurnRequest` (`400 VALIDATION_ERROR`) and `acquireIdempotencyLock` replay |
| Create | `tests/unit` | `tests/unit/operator-auth.test.ts` | Unit tests for `authorizeOperatorAccess` (`401`/`403`) and `auth.denied` audit logging |
| Create | `tests/unit` | `tests/unit/ai-timeout.test.ts` | Unit tests for `4000ms`/`500ms` caps, single retry, and safe `AiErrorCode` mapping |
| Create | `tests/unit` | `tests/unit/ai-grounding.test.ts` | Unit tests for `retrieveApprovedSources` (`approved === true && expiresAt > nowIso`, metadata/full-text match, `NO_APPROVED_EVIDENCE`) |
| Create | `tests/unit` | `tests/unit/ai-draft.test.ts` | Unit tests for `draftResponse` citation formatting and PII-safe handoff summaries |
| Create | `tests/unit` | `tests/unit/scoring.test.ts` | Unit tests for signal merge, `HOT`/`WARM`/`NURTURE` thresholds, and Seller/Partner bypass |
| Create | `tests/unit` | `tests/unit/routing-gate.test.ts` | Unit tests for `evaluatePolicyAndGrounding`, `decideRoutingAction` precedence, and AI timeout fallback (`EC-07`) |
| Create | `tests/unit` | `tests/unit/store.test.ts` | Unit tests for store CRUD, unique constraints, and `leads.contact_value` isolation |
| Create | `tests/unit` | `tests/unit/event-outbox.test.ts` | Unit tests for `event_id` uniqueness, retry backoff schedule, and `DEAD_LETTER` transition |
| Create | `tests/unit` | `tests/unit/layer-boundaries.test.ts` | Static import check enforcing `AGENTS.md` §2 (`packages/shared` zero `apps/*` imports; `apps/ai` zero `apps/api` imports) |
| Create | `tests/integration` | `tests/integration/turns.integration.test.ts` | End-to-end HTTP integration tests for `AC-01`–`AC-07` and `EC-01`–`EC-07` (including fault injection for AI timeout and webhook failure) |
| Create | `tests/integration` | `tests/integration/operator.integration.test.ts` | End-to-end HTTP integration tests for `AC-08` / `EC-08` (unauthorized `401`/`403`, authorized `200`, and `operator.override_recorded`) |

---

## 4. Verification & Test Plan

### 4.1 Acceptance Criteria & Edge-Case Traceability Matrix

| Criterion / Edge Case | Test Layer | Target Test File / Scenarios | Command |
| :--- | :--- | :--- | :--- |
| `AC-01` (`FR-01`, `FR-02`, `FR-04`) | Unit + Integration | `tests/unit/ai-grounding.test.ts`, `tests/integration/turns.integration.test.ts` — Approved, non-expired doc returns `ANSWER_GROUNDED` with `citations` (`sourceId`, `title`) and next step. | `npm test -- tests/integration/turns.integration.test.ts -t "AC-01"` |
| `AC-02` (`FR-02`, `FR-04`, `EC-01`, `EC-02`) | Unit + Integration | `tests/unit/routing-gate.test.ts`, `tests/integration/turns.integration.test.ts` — Missing/expired doc routes to `SAFE_DEFLECTION`/`ESCALATE_TO_HUMAN`; legal/probate/price commitment forces `ESCALATE_TO_HUMAN` with persisted `HandoffBrief` and zero fabricated claims. | `npm test -- tests/integration/turns.integration.test.ts -t "AC-02"` |
| `AC-03` (`FR-01`, `FR-03`, `FR-04`, `EC-03`) | Unit + Integration | `tests/unit/scoring.test.ts`, `tests/integration/turns.integration.test.ts` — Multi-turn buyer/investor signals merge incrementally, score `NURTURE` -> `WARM` -> `HOT`, ask focused clarifying question (`QUALIFY_AND_CAPTURE`) on ambiguity, and do not force Seller/Partner into buyer form. | `npm test -- tests/integration/turns.integration.test.ts -t "AC-03"` |
| `AC-04` (`FR-05`, `NFR-02`, `NFR-03`, `EC-04`) | Unit + Integration | `tests/unit/event-outbox.test.ts`, `tests/integration/turns.integration.test.ts` — Every turn records all 7 `StepTimingsMs` fields and PII-safe `decision.routed` audit log; emits versioned `lead.qualified` / `query.escalated` / `viewing.requested` with UUIDv4 `event_id`; webhook 5xx/timeout marks `FAILED_RETRYABLE` while visitor turn still succeeds (`200`). | `npm test -- tests/integration/turns.integration.test.ts -t "AC-04"` |
| `AC-05` (`EC-05`) | Unit + Integration | `tests/unit/api-boundary.test.ts`, `tests/integration/turns.integration.test.ts` — Empty/malformed payload returns `400 VALIDATION_ERROR` with `correlationId`, zero DB writes, zero emitted events, and zero raw PII in logs. | `npm test -- tests/integration/turns.integration.test.ts -t "AC-05"` |
| `AC-06` (`EC-06`) | Unit + Integration | `tests/unit/api-boundary.test.ts`, `tests/integration/turns.integration.test.ts` — Replayed `idempotencyKey` + `sessionId` returns cached `TurnResponse` (`x-idempotent-replay: true`) with zero duplicate escalations, lead mutations, or outbox events. | `npm test -- tests/integration/turns.integration.test.ts -t "AC-06"` |
| `AC-07` (`FR-02`, `FR-04`, `NFR-02`, `NFR-03`, `EC-07`) | Unit + Integration | `tests/unit/ai-timeout.test.ts`, `tests/integration/turns.integration.test.ts` — Simulated LLM timeout/5xx triggers deterministic `ESCALATE_TO_HUMAN` (or `SAFE_DEFLECTION`), sets `fallbackUsed: true`, logs `durationMs` + safe error code, and never fabricates facts. | `npm test -- tests/integration/turns.integration.test.ts -t "AC-07"` |
| `AC-08` (`NFR-03`, `EC-08`) | Unit + Integration | `tests/unit/operator-auth.test.ts`, `tests/integration/operator.integration.test.ts` — Unauthenticated (`401`) and non-operator (`403`) calls to `/api/v1/operator/*` return zero lead/brief data and log `auth.denied`; valid `AGENT`/`ADMIN` succeeds and logs `operator.override_recorded`. | `npm test -- tests/integration/operator.integration.test.ts -t "AC-08"` |

### 4.2 Cross-Cutting Engineering Checks
- **`durationMs` Timing (`NFR-02`)**: Integration tests assert every `TurnResponse.timingsMs` and `audit_logs.timings_json` contains non-negative numeric values for `validateAndDedupeMs`, `classifyMs`, `retrieveAndGateMs`, `scoreAndRouteMs`, `draftMs`, `persistAndEmitMs`, and `totalMs`.
- **PII Redaction (`NFR-03`)**: Unit & integration tests inject realistic emails (`buyer@example.com`) and phone numbers (`+91-9876543210`) into visitor messages and assert zero raw matches appear anywhere in `audit_logs`, `escalations.latest_message_context`, `event_outbox.payload_json`, or structured console logs—while confirming `leads.contact_value` stores the isolated contact.
- **Layer Boundaries (`NFR-01`)**: `tests/unit/layer-boundaries.test.ts` scans imports to guarantee `packages/shared` has zero imports from `apps/*`, `apps/ai` has zero imports from `apps/api`, and `apps/api` invokes `apps/ai` only through its public entrypoint.
- **Full Verification Command**: `npm run typecheck && npm run test:unit && npm run test:integration`

---

## 5. Safety, Migration & Rollback Checks

- **Feature Flag / Kill Switch**:
  - `ENABLE_LLM_ADVISORY` (env boolean, default `true`): When set to `false`, `apps/api` bypasses external LLM calls and runs purely deterministic retrieval/deflection/escalation fallback (`EC-07` safe mode) with zero downtime.
  - `ENABLE_WEBHOOK_DISPATCH` (env boolean, default `true`): When set to `false`, events still persist cleanly in `event_outbox` as `PENDING` without firing outbound HTTP requests.
- **DB Migration Safety**:
  - All 7 Postgres tables (`sessions`, `leads`, `escalations`, `idempotency_keys`, `event_outbox`, `audit_logs`, `approved_documents`) and the `approved_documents` full-text GIN index are net-new greenfield DDL statements (`CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`)—100% backward-compatible and reversible.
  - Raw visitor contact (`leads.contact_value`) is isolated in a single column/table and excluded from all audit, escalation, and event tables.
- **Rollback Plan**:
  1. Toggle `ENABLE_LLM_ADVISORY=false` or `ENABLE_WEBHOOK_DISPATCH=false` for immediate blast-radius containment without redeployment.
  2. Revert the feature commit/branch cleanly via `git revert <commit>` (no destructive schema changes or data migrations to unwind).
  3. Because `event_outbox` uses UUIDv4 `event_id` and `idempotency_keys` stores `idempotency_key` + `session_id`, replaying queued events after rollback/recovery will not duplicate downstream CRM/n8n actions.
- **Pre-Merge Gate (Stage 6)**:
  - Run `npm run typecheck && npm run test:unit && npm run test:integration` and record exact observed outputs in `06-verification-log.md`.
  - Complete isolated adversarial review via `.agents/agents/reviewer.md` and resolve all `BLOCKER` findings before marking Stage 6 Done.
