# `apps/api` — Backend Layer

Owns HTTP/RPC APIs, authentication & authorization, domain & routing logic, database persistence, webhooks, and structured audit logging.

## Layer Rules
- **Allowed Imports**: `packages/shared`; calls `apps/ai` only through explicit service/contract boundaries defined in HLD/LLD.
- **Security & Auth**: All authentication, RBAC/ABAC authorization, webhook signature verification, and boundary schema validation are enforced here.
- **Observability & Audit**: Every endpoint, DB query, external call, and routing/HITL decision must record `correlationId`, `step`, `status`, and `durationMs` without logging raw PII.
- **Initialization**: Choose your backend stack (e.g., FastAPI, NestJS, Express, Go, etc.) during Project Stage 3 (HLD) and scaffold code only after Stage 5 approval.
