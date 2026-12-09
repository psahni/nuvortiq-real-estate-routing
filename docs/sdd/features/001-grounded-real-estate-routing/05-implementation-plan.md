# Implementation Plan (Stage 5) — 001-grounded-real-estate-routing: Grounded Real Estate Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **References**: [`01-spec.md`](./01-spec.md) | [`04-low-level-design.md`](./04-low-level-design.md)
- **Status**: `Draft`
- **Created**: `2026-12-09`
- **Approved By**: `<Pending>`

---

## 1. Execution Order & Strategy
Follow strict bottom-up layer order so each step builds and tests cleanly:
1. `packages/shared` -> shared schemas, types, errors, audit/telemetry contracts
2. `apps/api` -> migrations, domain/routing logic, endpoints, webhooks, logging
3. `apps/ai` -> retrieval, prompts, classification, grounding, fallbacks
4. `apps/web` -> UI components, forms, dashboards, API integration
5. `tests/` -> unit, integration, and E2E suites

---

## 2. Ordered Atomic Tasks (`T-*`)
| Task ID | Layer | Atomic Task Description | Mapped `FR-*` / `AC-*` / `EC-*` | Depends On | Verification Check |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `T-01` | `shared` | Define shared DTOs, validation schemas, and audit event types | `FR-01`, `NFR-02` | None | Shared unit/type tests pass |
| `T-02` | `api` | Implement persistence model, service, and API endpoint with `durationMs` + audit logging | `FR-01`, `EC-01`, `AC-01` | `T-01` | API unit + integration tests pass |
| `T-03` | `ai` | Implement AI pipeline, structured output validation, and fallback mode | `FR-02`, `EC-02` | `T-01` | AI unit + contract tests pass |
| `T-04` | `web` | Implement UI flow and error/fallback states | `FR-01`, `AC-01` | `T-01`, `T-02` | Web build + component tests pass |
| `T-05` | `tests` | Add end-to-end tests covering all `AC-*` and `EC-*` | `AC-01`, `AC-02`, `EC-01`, `EC-02` | `T-02`, `T-03`, `T-04` | Full test suite passes |

---

## 3. File-by-File Change List
| Action | Layer | File Path | Purpose |
| :--- | :--- | :--- | :--- |
| Create | `shared` | `packages/shared/...` | Shared schemas & contracts |
| Create | `api` | `apps/api/...` | Endpoint, service, audit/timing instrumentation |
| Create | `ai` | `apps/ai/...` | AI handler & fallback logic |
| Create | `web` | `apps/web/...` | UI component & API client call |
| Create | `tests` | `tests/...` | Unit, integration, and E2E tests |

---

## 4. Verification & Test Plan
| Criterion / Edge Case | Test Layer (`unit`/`integration`/`e2e`) | Target Test File / Case | Command |
| :--- | :--- | :--- | :--- |
| `AC-01` | Integration / E2E | `tests/...` | `<test command>` |
| `AC-02` | Integration | `tests/...` | `<test command>` |
| `EC-01` | Unit / Integration | `tests/...` | `<test command>` |
| `EC-02` | Integration (fault injection) | `tests/...` | `<test command>` |
| `NFR-01` (`durationMs`) | Integration | Assert structured log emits `durationMs` | `<test command>` |
| `NFR-02` (PII hygiene) | Unit / Review | Assert PII fields are redacted in logs | `<test command>` |

---

## 5. Safety, Migration & Rollback Checks
- **Feature Flag / Kill Switch**: `<Flag name or N/A>`
- **DB Migration Safety**: Backward-compatible / reversible? `<Yes/No + details>`
- **Rollback Plan**: Exact steps to safely revert code, config, or migrations without data loss.
- **Pre-Merge Gate**: Isolated `.agents/agents/reviewer.md` review + completed `06-verification-log.md`.
