# Verification Log (Stage 6) — 001-grounded-real-estate-routing: Grounded Real Estate Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **Plan Reference**: [`05-implementation-plan.md`](./05-implementation-plan.md)
- **Spec & LLD References**: [`01-spec.md`](./01-spec.md) | [`04-low-level-design.md`](./04-low-level-design.md)
- **Status**: `Verified` *(Core Backend, Advisory AI, Shared Contracts & Test Suite — `apps/web` browser UI scoped for next phase per `05-implementation-plan.md` §1)*
- **Verified On**: `2026-12-11`
- **Verified By**: `Antigravity (Stage 6 Implementer + Isolated Adversarial Reviewer)`

---

## 1. Pre-Flight SDD Gate Check

- [x] `01-spec.md` — Approved (`Prashant Sahni`, `2026-12-09`)
- [x] `02-non-technical-design.md` — Approved (`Prashant Sahni`, `2026-12-09`)
- [x] `03-high-level-design.md` — Approved (`Prashant Sahni`, `2026-12-09`)
- [x] `04-low-level-design.md` — Approved (`Prashant Sahni`, `2026-12-09`)
- [x] `05-implementation-plan.md` — Authorized for sequential Tasks 1–6 execution *(Note: file header still shows `Status: In Review`; update header to `Approved` on next docs pass if desired.)*

---

## 2. Implemented Task Checklist

| Task ID | Status | Notes / Commit / Files |
| :--- | :---: | :--- |
| `T-01` | [x] | `2eb978a` — Monorepo bootstrap (`package.json`, `tsconfig.base.json`, `vitest.config.ts`) and core types/enums (`packages/shared/src/types.ts`, `packages/shared/src/index.ts`). |
| `T-02` | [x] | `2eb978a` — Zod runtime schemas (`packages/shared/src/schemas.ts`), `redactPii()` / `redactPiiDeep()` (`packages/shared/src/redact.ts`), and `tests/unit/shared.test.ts` (14 tests). |
| `T-03` | [x] | `1fd4a89` — `validateTurnRequest` (`apps/api/src/middleware/validateTurnRequest.ts`), `acquireIdempotencyLock` (`apps/api/src/middleware/idempotency.ts`), `tests/unit/api-boundary.test.ts` (7 tests), `tests/integration/api-task2.integration.test.ts` (3 tests). |
| `T-04` | [x] | `1fd4a89` — `authorizeOperatorAccess` (`apps/api/src/middleware/operatorAuth.ts`) and `tests/unit/operator-auth.test.ts` (4 tests). |
| `T-05` | [x] | `f3b6616` — `AiService` contracts (`apps/ai/src/contracts.ts`), bounded timeout/retry guard (`apps/ai/src/timeout.ts`), `tests/unit/ai-timeout.test.ts` (6 tests). |
| `T-06` | [x] | `f3b6616` — Advisory `classifyTurn` (`apps/ai/src/classify.ts`), read-only `retrieveApprovedSources` (`apps/ai/src/retrieve.ts`), `tests/unit/ai-grounding.test.ts` (8 tests), `tests/integration/ai-task3.integration.test.ts` (4 tests). |
| `T-07` | [x] | `f3b6616` — Constrained `draftResponse` (`apps/ai/src/draft.ts`), public `createAiService()` barrel (`apps/ai/src/index.ts`), `tests/unit/ai-draft.test.ts` (5 tests). Hardened `MISSING_FIELD_PROMPTS` with `"contact"` key in Task 6 (`R-04`). |
| `T-08` | [x] | `1fd4a89` — `mergeQualificationSignals`, `scoreLeadPriority` (`apps/api/src/domain/scoring.ts`), `tests/unit/scoring.test.ts` (7 tests). |
| `T-09` | [x] | `1fd4a89` — `evaluatePolicyAndGrounding`, deterministic `decideRoutingAction` (`apps/api/src/domain/policyAndRouting.ts`), `tests/unit/routing-gate.test.ts` (7 tests), `tests/integration/api-task4.integration.test.ts` (6 tests). |
| `T-10` | [x] | `bb4be45` — `Store` interface (`apps/api/src/store/types.ts`), `MemoryStore` (`apps/api/src/store/memoryStore.ts`), `PostgresStore` (`apps/api/src/store/postgresStore.ts`), `tests/unit/store.test.ts` (4 tests). |
| `T-11` | [x] | `bb4be45` — `OutboxDispatcher` (`apps/api/src/events/outboxDispatcher.ts`), `StepTimingsMs` + PII-redacted `auditLogger` (`apps/api/src/observability/auditLogger.ts`), `tests/unit/event-outbox.test.ts` (5 tests). |
| `T-12` | [x] | `bb4be45` — `POST /api/v1/turns` orchestrator (`apps/api/src/routes/turns.ts`), HTTP app (`apps/api/src/app.ts`), `tests/integration/turns.integration.test.ts` (7 tests). Hardened post-commit idempotency lock handling (`R-02`) in Task 6. |
| `T-13` | [x] | `bb4be45` — Protected operator routes (`apps/api/src/routes/operator.ts`), `tests/integration/operator.integration.test.ts` (1 test). Hardened pre-auth body handling on `PATCH` (`R-03`) in Task 6. |
| `T-14` | [x] | Task 6 — Added AST-based static import & mutation boundary test `tests/unit/layer-boundaries.test.ts` (4 tests) verifying `NFR-01` / `AGENTS.md` §2; full `npm run test:unit` (11 files, 71 tests) passes 100%. |
| `T-15` | [x] | Task 6 — Expanded `tests/integration/turns.integration.test.ts` with HTTP-level `classifyTurn` timeout (`AC-07`) and `PARTNER_BROKER` bypass (`AC-03`/`EC-03`) assertions (`R-05`); full `npm run test:integration` (5 files, 21 tests) passes 100%. |

---

## 3. Acceptance Criteria (`AC-*`) & Edge Case (`EC-*`) Traceability

| ID | Mapped Requirements | Verification Method | Test File / Evidence | Result |
| :--- | :--- | :--- | :--- | :---: |
| `AC-01` | `FR-01`, `FR-02`, `FR-04` | Automated (`unit` + `integration`) | `tests/unit/ai-grounding.test.ts`, `tests/unit/routing-gate.test.ts`, `tests/integration/turns.integration.test.ts` (`AC-01`) — Approved non-expired doc returns `ANSWER_GROUNDED` with `citations`, `StepTimingsMs`, and `decision.routed` audit (`DR-01`). | `PASS` |
| `AC-02` | `FR-02`, `FR-04`, `EC-01`, `EC-02` | Automated (`unit` + `integration`) | `tests/unit/ai-grounding.test.ts`, `tests/unit/routing-gate.test.ts`, `tests/integration/turns.integration.test.ts` (`AC-02`) — Expired/missing evidence routes to `SAFE_DEFLECTION`; legal/probate query forces `ESCALATE_TO_HUMAN` with persisted `HandoffBrief` and `query.escalated` outbox event. | `PASS` |
| `AC-03` | `FR-01`, `FR-03`, `FR-04`, `EC-03` | Automated (`unit` + `integration`) | `tests/unit/scoring.test.ts`, `tests/unit/ai-draft.test.ts`, `tests/integration/turns.integration.test.ts` (`AC-03`) — Multi-turn buyer signals merge incrementally (`NURTURE` -> `WARM` -> `HOT`), emit `lead.qualified` + `viewing.requested`, ask focused clarifying prompts (`QUALIFY_AND_CAPTURE`), and bypass consumer buyer scoring for `PARTNER_BROKER` / `SELLER_PROBATE`. | `PASS` |
| `AC-04` | `FR-05`, `NFR-02`, `NFR-03`, `EC-04` | Automated (`unit` + `integration`) | `tests/unit/event-outbox.test.ts`, `tests/unit/shared.test.ts`, `tests/integration/turns.integration.test.ts` (`AC-03`, `AC-04`) — Every turn records all 7 `StepTimingsMs` fields and PII-safe `decision.routed` audit log; emits versioned `lead.qualified` / `query.escalated` / `viewing.requested` with unique UUIDv4 event IDs; webhook 5xx failure marks `FAILED_RETRYABLE` and logs `webhook.delivery_failed` while visitor turn returns `200`. | `PASS` |
| `AC-05` | `EC-05` | Automated (`unit` + `integration`) | `tests/unit/api-boundary.test.ts`, `tests/integration/api-task2.integration.test.ts`, `tests/integration/turns.integration.test.ts` (`AC-05`) — Empty/malformed payload rejected with `400 VALIDATION_ERROR` + `correlationId`, zero DB writes, zero outbox events, and zero raw PII in logs. | `PASS` |
| `AC-06` | `EC-06` | Automated (`unit` + `integration`) | `tests/unit/api-boundary.test.ts`, `tests/integration/api-task2.integration.test.ts`, `tests/integration/turns.integration.test.ts` (`AC-06`) — Replayed `idempotencyKey` + `sessionId` returns cached `TurnResponse` with `x-idempotent-replay: true` and zero duplicate escalations, lead mutations, or outbox events; transient pre-commit failure releases lock cleanly for retry. | `PASS` |
| `AC-07` | `FR-02`, `FR-04`, `NFR-02`, `NFR-03`, `EC-07` | Automated (`unit` + `integration`) | `tests/unit/ai-timeout.test.ts`, `tests/unit/routing-gate.test.ts`, `tests/integration/api-task4.integration.test.ts`, `tests/integration/turns.integration.test.ts` (`AC-07` Case A `draftResponse` 503 + Case B `classifyTurn` timeout) — Deterministic `ESCALATE_TO_HUMAN` (`DR-07`) with `fallbackUsed: true`, `AI_UPSTREAM_ERROR`/`AI_TIMEOUT`, `citations: []`, and `StepTimingsMs`. | `PASS` |
| `AC-08` | `NFR-03`, `EC-08` | Automated (`unit` + `integration`) | `tests/unit/operator-auth.test.ts`, `tests/integration/api-task2.integration.test.ts`, `tests/integration/operator.integration.test.ts` (`AC-08`) — Unauthenticated (`401`) and non-operator (`403`) requests return zero lead/brief data and emit `auth.denied`; valid `AGENT`/`ADMIN` requests succeed without exposing `leads.contact_value` and log PII-redacted `operator.override_recorded`. | `PASS` |
| `EC-01`–`EC-08` | Edge Cases & Safe-Stop Rules | Automated (`unit` + `integration`) | All 8 edge cases explicitly verified across the unit and integration suites mapped above. | `PASS` |
| `NFR-01` | Monorepo Layer Boundaries | Automated (`unit` AST scan) | `tests/unit/layer-boundaries.test.ts` (4 tests) — Enforces `packages/shared` zero `apps/*` deps, `apps/ai` zero `apps/api`/`apps/web`/DB client/SQL mutation helpers, `apps/api` imports `@nuvortiq/ai` public entrypoint only, and future-proof `apps/web` guard. | `PASS` |

---

## 4. Commands Executed & Results

```text
$ npm run typecheck && npm run test:unit && npm run test:integration

> nuvortiq-real-estate-routing@0.1.0 typecheck
> npm run typecheck --workspaces --if-present

> @nuvortiq/shared@0.1.0 typecheck
> tsc --noEmit -p tsconfig.json

> @nuvortiq/ai@0.1.0 typecheck
> tsc --noEmit -p tsconfig.json

> @nuvortiq/api@0.1.0 typecheck
> tsc --noEmit -p tsconfig.json

> nuvortiq-real-estate-routing@0.1.0 test:unit
> vitest run tests/unit

 Test Files  11 passed (11)
      Tests  71 passed (71)
   Duration  479ms

> nuvortiq-real-estate-routing@0.1.0 test:integration
> vitest run tests/integration

 Test Files  5 passed (5)
      Tests  21 passed (21)
   Duration  303ms

Exit code: 0 (92 / 92 automated tests passing; 0 type errors)
```

```text
$ grep -rnE '(sk-[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{10,}|console\.(log|error|warn|debug))' packages/ apps/
(exit code 1 — 0 matches: zero hardcoded secrets and zero raw console logging in packages/ or apps/)
```

*(Note: No separate ESLint/Prettier or build script is configured in root `package.json`; strict TypeScript checking via `tsc --noEmit` across all workspaces serves as the static typecheck gate.)*

---

## 5. Observability, Audit & Security Verification

- [x] **Step Timing (`durationMs`)**: Verified `TurnResponse.timingsMs` and `audit_logs.timings_json` record all 7 non-negative `StepTimingsMs` fields (`validateAndDedupeMs`, `classifyMs`, `retrieveAndGateMs`, `scoreAndRouteMs`, `draftMs`, `persistAndEmitMs`, `totalMs`) alongside `correlationId`.
- [x] **Audit / Decision Logging**: Verified all 5 structured audit event types (`decision.routed`, `event.enqueued`, `webhook.delivery_failed`, `auth.denied`, `operator.override_recorded`) are persisted and emitted to the structured log sink.
- [x] **Security & PII Hygiene**: Verified zero hardcoded secrets, zero raw `console.*` logging, parameterized SQL in `PostgresStore`, server-side Bearer + RBAC enforcement (`AGENT`/`ADMIN`), raw contact isolated strictly to `leads.contact_value` (never returned in `LeadSummary` or written to `audit_logs`, `escalations`, or `event_outbox`), and email/phone/token masking via `redactPii()` / `redactPiiDeep()`.
- [x] **Layer Boundaries**: Verified statically via AST inspection in `tests/unit/layer-boundaries.test.ts` (`packages/shared`, `apps/ai`, `apps/api`, and `apps/web` guard).

---

## 6. Isolated Reviewer Sign-Off (`.agents/agents/reviewer.md`)

- **Verdict**: `APPROVE WITH MINOR NOTES`
- **Blockers Resolved**: `0 / 0` *(zero `BLOCKER` findings)*
- **Findings Remediated in Task 6**:
  - `R-02` (**MAJOR — Resilience**, `apps/api/src/routes/turns.ts`): Guarded `lock.release()` with `transactionCommitted` and wrapped post-commit `lock.complete(turnResponse)` so a lock-completion failure after DB commit never releases the idempotency lock or duplicates side effects on retry.
  - `R-03` (**MAJOR — Security**, `apps/api/src/app.ts`): Short-circuited unauthenticated `PATCH /api/v1/operator/escalations/:escalationId` to `authorizeOperatorAccess` (`401 UNAUTHORIZED` + `auth.denied` audit) before reading the request body, and wrapped `decodeURIComponent` / `readJsonBody` to return `400 VALIDATION_ERROR` instead of `500`.
  - `R-04` (**MINOR — Spec**, `apps/ai/src/draft.ts`): Added `"contact"` key alongside `"contactProvided"` in `MISSING_FIELD_PROMPTS` so clarifying prompts render naturally when only contact info is missing.
  - `R-05` (**MINOR — Tests**, `tests/integration/turns.integration.test.ts`): Added HTTP-level integration assertions for `classifyTurn` timeout (`AC-07` Case B) and `PARTNER_BROKER` bypass (`AC-03` / `EC-03`).
  - `R-08` (**MINOR — Spec**): Completed this `06-verification-log.md`.

---

## 7. Spec Drift / Residual Risks & Next Phase Readiness

- **Spec Drift / Follow-Up Items (Non-Blocking for `apps/web` UI)**:
  1. **`R-01` — Event Envelope Key (`eventId` vs `event_id`)**: `VersionedEventEnvelope` in `packages/shared/src/types.ts` / `schemas.ts` currently uses camelCase `eventId` (matching `EventDeliveryRecord.eventId`), whereas `01-spec.md` (`FR-05`, `A-02`) and `04-low-level-design.md` §2.1 reference snake_case `event_id`. Decide before connecting live `n8n` webhooks whether to align the wire payload to `event_id` or update `04-low-level-design.md` §2.1 to `eventId`.
  2. **`R-06` — `persistAndEmitMs` Measurement Scope**: `timer.snapshot()` in `apps/api/src/routes/turns.ts` captures `persistAndEmitMs` before `commitTurnTransaction` executes so the timing snapshot can be persisted inside the same atomic audit record. Consider emitting post-commit DB write latency in the structured log sink when running against live Postgres.
  3. **`R-07` — `PostgresStore.updateEscalation` Transaction**: Wrap the 3 sequential updates (`escalations`, `leads`, `sessions`) in `apps/api/src/store/postgresStore.ts` inside a single `BEGIN`/`COMMIT`/`ROLLBACK` transaction before production Postgres rollout.
- **Readiness for `apps/web` Browser UI**:
  - **IMPLEMENTED & VERIFIED (2026-12-12)**. Added `@nuvortiq/web` (`apiClient.ts`, `chatState.ts`, `ChatWidget.ts`, `operatorState.ts`, `OperatorQueueView.ts`, `main.ts`, Vite config, and styles), exported `LeadSummary` / operator list schemas from `@nuvortiq/shared`, and added `apps/api/src/server.ts` + CORS support for local browser testing.
  - **Verification Output**:
    - `npm run typecheck`: PASS (`@nuvortiq/shared`, `@nuvortiq/ai`, `@nuvortiq/api`, `@nuvortiq/web`)
    - `npm run test:unit`: PASS (14 files, 80/80 tests including `web-api-client.test.ts`, `web-chat-widget.test.ts`, `web-operator-queue.test.ts`, and strict `apps/web` boundary checks in `layer-boundaries.test.ts`)
    - `npm run test:integration`: PASS (6 files, 22/22 tests including live HTTP `web-client.integration.test.ts`)
    - `npm run build --workspace=apps/web`: PASS (`vite build`, 24 modules transformed)
