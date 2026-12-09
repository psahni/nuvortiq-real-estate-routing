# `apps/web` — Frontend Layer

Owns all user-facing UI: portals, widgets, dashboards, forms, and client-side state.

## Layer Rules
- **Allowed Imports**: `packages/shared` (DTOs, validation schemas, error codes, display helpers).
- **Forbidden Imports**: Never import directly from `apps/api` or `apps/ai` internals. Communicate strictly over versioned API contracts defined in Stage 4 (`04-low-level-design.md`).
- **Observability**: Propagate `x-correlation-id` on API requests where applicable and surface user-safe error/fallback states.
- **Initialization**: Choose your frontend stack (e.g., Next.js, React + Vite, etc.) during Project Stage 3 (HLD) and scaffold code only after Stage 5 approval.
