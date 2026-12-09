# `packages/shared` — Shared Contracts & Helpers

Owns cross-layer types, validation schemas (Zod / JSON Schema / Pydantic), error codes, telemetry (`durationMs`) & audit event contracts, and pure utility functions.

## Layer Rules
- **Zero Upward Dependencies**: `packages/shared` must **never** import from `apps/web`, `apps/api`, or `apps/ai`.
- **Contract-First**: Define or update shared request/response DTOs and event schemas here first (Task `T-01` in Stage 5) before implementing `apps/api`, `apps/ai`, or `apps/web`.
- **Purity**: Keep utilities deterministic, side-effect-free, and thoroughly unit tested.
