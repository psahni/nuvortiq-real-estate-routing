# `tests/` — Layered Verification Suites

All tests trace directly to `FR-*`, `EC-*`, and `AC-*` IDs in `docs/sdd/features/<NNN>-<slug>/01-spec.md` and are recorded in `06-verification-log.md`.

## Suite Structure
- `tests/unit/` — Fast, isolated tests for pure logic, schemas (`packages/shared`), routing rules, state transitions, PII redaction, and prompt/output parsers.
- `tests/integration/` — API endpoints, DB migrations/queries, webhook signature & idempotency checks, AI contract & fault-injection/fallback tests, and `durationMs`/audit log assertions.
- `tests/e2e/` — End-to-end user journey tests across `apps/web` -> `apps/api` -> `apps/ai` mapped 1:1 to `AC-*` acceptance criteria.
