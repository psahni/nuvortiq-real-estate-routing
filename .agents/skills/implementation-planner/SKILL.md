---
name: implementation-planner
description: Guides Stage 5 (Implementation Plan) for projects (`05-master-plan.md`) and features (`05-implementation-plan.md`), producing ordered atomic tasks mapped to FR-*/AC-*, file-by-file change lists, verification plans, and rollback checks.
---

# Implementation Planner Skill (Stage 5)

Use this skill **only after Stages 1–4 are Approved** to produce `05-implementation-plan.md` (or `docs/sdd/project/05-master-plan.md` at the project level).

## Goal
Translate the approved LLD into a deterministic, low-risk, ordered execution plan where every task is atomic, traceable to `FR-*`/`AC-*`, and verifiable.

---

## Mandatory Sections & Quality Bar

1. **Execution Strategy & Layer Ordering**:
   - Order changes bottom-up so dependencies compile and test cleanly at every step:
     1. `packages/shared` (types, validation schemas, error codes, telemetry/audit event contracts)
     2. `apps/api` (DB schemas/migrations, domain/routing logic, endpoints, webhooks, logging)
     3. `apps/ai` (retrieval, classification, grounding, prompts, evaluators, fallback handlers)
     4. `apps/web` (UI components, portals, widgets, dashboards, API client integration)
     5. `tests/` (unit, integration, and E2E suites)
2. **Ordered Atomic Task Breakdown (`T-01`, `T-02`, ...)**:
   - Each task must specify:
     - **Task ID** (`T-01`, ...)
     - **Layer** (`shared` | `api` | `ai` | `web` | `tests` | `docs`)
     - **Description** (concrete, small enough to implement and verify independently)
     - **Mapped Requirements** (`FR-*`, `NFR-*`, `EC-*`, `AC-*`)
     - **Dependencies** (prior `T-*` IDs)
     - **Verification Command / Check** (how to confirm this specific task works)
3. **File-by-File Change List**:
   - Explicit table of files to **Create**, **Modify**, or **Delete** across `packages/shared`, `apps/api`, `apps/ai`, `apps/web`, and `tests/`, with a one-line purpose for each.
4. **Verification & Test Plan**:
   - Traceability matrix mapping every `AC-*` and `EC-*` to exact test suites (`tests/unit`, `tests/integration`, `tests/e2e`) and verification commands.
   - Explicit checks for `durationMs` logging, audit/decision events, PII redaction, and layer boundary compliance.
5. **Safety, Migration & Rollback Checks**:
   - Feature flags / kill switches (if applicable).
   - Backward-compatible schema migration & rollback steps.
   - Data safety checks and blast-radius mitigation.

---

## Workflow

1. Cross-check `01-spec.md` through `04-low-level-design.md` to ensure **100% coverage** of `FR-*`, `NFR-*`, `EC-*`, and `AC-*`.
2. Populate `05-implementation-plan.md` completely.
3. Self-check:
   - Does every `FR-*` and `AC-*` appear in at least one `T-*` task and at least one verification check?
   - Does the file list respect all monorepo layer boundaries in `AGENTS.md`?
   - Are tasks small, ordered, and unambiguous?
4. Set status to `In Review`, summarize the task sequence and risk/rollback posture for the user, and **wait for explicit approval** before invoking `feature-implementer` (Stage 6).
