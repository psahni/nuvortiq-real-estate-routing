# AGENTS.md — Master Operating Contract (Spec-Driven Development)

This file is the **single source of truth** for all AI coding agents operating in this repository (Antigravity, Gemini CLI, Claude Code, Cursor, and any automated sub-agents).

---

## 1. Core Principle: Specification Before Code

**No application code, schema, prompt, or test implementation may be written for any project or feature until Stages 1–5 are documented and explicitly approved by the user.**

Every project and every feature follows a strict **6-Stage Spec-Driven Development (SDD) Lifecycle**:

| Stage | Artifact | Location (Feature) | Gate Condition to Advance |
| :--- | :--- | :--- | :--- |
| **Stage 1** | Specification | `01-spec.md` | `FR-*`, `NFR-*`, `EC-*`, `AC-*`, and out-of-scope boundaries complete & approved |
| **Stage 2** | Non-Technical Design | `02-non-technical-design.md` | User journeys, workflows, roles, HITL boundaries, and routing rules approved |
| **Stage 3** | High-Level Technical Design (HLD) | `03-high-level-design.md` | Architecture diagram, layer boundaries, data flow, integrations, security/PII, and observability hooks approved |
| **Stage 4** | Low-Level Technical Design (LLD) | `04-low-level-design.md` | Data schemas, API contracts, state machines, interfaces, error/fallback modes, `durationMs` & audit logging approved |
| **Stage 5** | Implementation Plan | `05-implementation-plan.md` | Atomic tasks mapped to `FR-*`/`AC-*`, file-by-file change list, verification plan, and rollback checks approved |
| **Stage 6** | Implementation & Verification | Code + Tests + `06-verification-log.md` | All `AC-*` verified with passing tests, reviewer check complete, verification log signed off |

### Hard Gates (Non-Negotiable)
1. **No Premature Coding**: If the user asks to "build X" or "add feature Y" without existing approved docs in `docs/sdd/features/<NNN>-<slug>/`, STOP, invoke the `sdd-orchestrator` skill, scaffold the feature folder via `./scripts/new-feature.sh <slug>`, and begin at **Stage 1**.
2. **Project Baseline First**: Before starting the first feature on a newly cloned project, ensure the project-level baseline in `docs/sdd/project/` (`01-project-spec.md` through `05-master-plan.md`) is populated and approved.
3. **Explicit Approval Checkpoints & Intermediate Stage Stops**: After completing each stage (or a user-requested batch of design stages), summarize key decisions and wait for explicit user approval (`Approved`, `Proceed`, etc.):
   - Do not generate design docs (`02`, `03`, `04`) until `01-spec.md` is complete and confirmed.
   - Do not generate `05-implementation-plan.md` until `02-non-technical-design.md`, `03-high-level-design.md`, and `04-low-level-design.md` exist, align with the spec, and are confirmed.
   - Do not write or modify feature code until `05-implementation-plan.md` is explicitly approved.
4. **Traceability**: Every code change and test case in Stage 6 must trace back to an `FR-*` and `AC-*` in `01-spec.md` and a task ID (`T-*`) in `05-implementation-plan.md`.
5. **Spec Drift Prevention**: If implementation uncovers a requirement gap, edge case, or design constraint, **pause coding**, update the relevant SDD document(s) first, get user confirmation if scope/contract changes, and then resume coding.

### Allowed Exceptions (Lightweight Fast-Path)
The full 6-stage ceremony may be skipped **only** when the user explicitly confirms the change is:
- A typo, comment, or documentation-only fix.
- A formatting/linting-only change with zero behavioral impact.
- An emergency hotfix explicitly authorized by the user (which must still be backfilled into the relevant feature SDD + `06-verification-log.md` immediately afterward).

---

## 2. Monorepo Layer Architecture & Boundaries

This repository enforces strict separation of concerns across layers:

```text
apps/
  web/       -> Frontend layer: UI, portals, widgets, dashboards, client state
  api/       -> Backend layer: REST/GraphQL/RPC APIs, domain/routing logic, DB, auth, webhooks
  ai/        -> AI layer: retrieval, classification, grounding, prompts, evaluators, agents
packages/
  shared/    -> Shared types, schemas (Zod/JSON Schema/Pydantic), event contracts, pure utilities
tests/
  unit/        -> Fast, isolated unit tests per layer
  integration/ -> Cross-module, DB, API, and AI contract tests
  e2e/         -> End-to-end user journey tests mapped to AC-*
```

### Layer Dependency Rules
- `apps/web` may import from `packages/shared`. It **must never** import directly from `apps/api` or `apps/ai` internals; all communication happens over versioned API contracts.
- `apps/api` may import from `packages/shared` and invoke `apps/ai` via defined service/contract interfaces (HTTP, RPC, queue, or package boundary defined in HLD/LLD).
- `apps/ai` may import from `packages/shared`. It **must never** directly mutate backend transactional tables or bypass `apps/api` authorization rules.
- `packages/shared` has **zero dependencies** on `apps/*`. All shared DTOs, error codes, and telemetry/audit event schemas live here.

---

## 3. Cross-Cutting Engineering Standards

Every feature designed and implemented in this repository must address:

1. **Observability & Step Timing**:
   - Instrument every significant workflow step, external API call, DB query, and AI inference call with structured logging including `correlationId`, `step`, `status`, and `durationMs`.
2. **Audit & Decision Logging**:
   - Log all routing decisions, human-in-the-loop (HITL) escalations, AI classifications/confidence scores, and state transitions in a structured, queryable audit format.
3. **Security & PII Hygiene**:
   - Never log raw PII, secrets, API keys, or credentials.
   - Validate and sanitize all external inputs at system boundaries using schemas from `packages/shared`.
   - Enforce least-privilege authz checks in `apps/api` (never rely solely on frontend or prompt-level guards).
4. **Error & Fallback Modes**:
   - Every external dependency and AI call must define explicit timeouts, retry policies, circuit-breaking/fallback behavior, and user-safe error messages in Stage 4 (`04-low-level-design.md`).

---

## 4. Skills Routing

Use the repository skills in `.agents/skills/` to execute each stage consistently:

| Skill | Path | When to Use |
| :--- | :--- | :--- |
| `sdd-orchestrator` | `.agents/skills/sdd-orchestrator/SKILL.md` | **Default entry point** for any new project, feature, or change request. Enforces stage gates. |
| `spec-writer` | `.agents/skills/spec-writer/SKILL.md` | Writing or updating Stage 1 (`01-project-spec.md` / `01-spec.md`). |
| `design-architect` | `.agents/skills/design-architect/SKILL.md` | Writing or updating Stages 2, 3, and 4 (Non-Technical, HLD, LLD). |
| `implementation-planner` | `.agents/skills/implementation-planner/SKILL.md` | Writing or updating Stage 5 (`05-master-plan.md` / `05-implementation-plan.md`). |
| `feature-implementer` | `.agents/skills/feature-implementer/SKILL.md` | Executing Stage 6 coding, testing, and `06-verification-log.md` after Stages 1–5 are approved. |
| `git-sync-main` | `.agents/skills/git-sync-main/SKILL.md` | Safely checking out and fast-forward syncing the default `main` branch with `origin`. |
| `git-commit-push` | `.agents/skills/git-commit-push/SKILL.md` | Scanning for secrets/PII, staging all intended changes, writing a Conventional Commit message, and pushing. |
| `git-create-pr` | `.agents/skills/git-create-pr/SKILL.md` | Creating an SDD-traceable Pull Request via `gh pr create` with spec/AC links and verification status. |
| `run-tests` | `.agents/skills/run-tests/SKILL.md` | Auto-detecting and running unit, integration, and E2E test suites with verified pass/fail output. |
| `lint-and-grammar` | `.agents/skills/lint-and-grammar/SKILL.md` | Running ESLint/Prettier/typecheckers/Ruff plus grammar, spelling, and SDD clarity checks. |
| `code-reviewer` | `.agents/skills/code-reviewer/SKILL.md` | Reviewing diffs/PRs against SDD specs, layer boundaries, `durationMs`/audit logging, and test quality. |
| `ac-matcher` | `.agents/skills/ac-matcher/SKILL.md` | Auditing 1:1 traceability of every `AC-*`, `FR-*`, and `EC-*` against code, tests, and `06-verification-log.md`. |
| `security-check` | `.agents/skills/security-check/SKILL.md` | Auditing secrets, PII leakage, input validation, authn/authz, webhook/AI safety, and dependency vulnerabilities. |
| `layman-summary` | `.agents/skills/layman-summary/SKILL.md` | Summarizing the last implemented task, commit, or feature in plain, jargon-free English for non-technical stakeholders. |
| `interviewer` | `.agents/skills/interviewer/SKILL.md` | Conducting a 5-question technical interview on the last implementation (default), last N commits, a feature name, or a keyword to test understanding. |

---

## 5. Sub-Agent Rules

By default, execute the SDD workflow with **one primary orchestrator/implementer** guided by the stage skills—avoid heavy multi-agent meshes that cause context drift. Invoke optional targeted sub-agents in `.agents/agents/` only when isolation or an independent audit pass adds clear value:

- **Researcher** (`.agents/agents/researcher.md`):
  - **When to invoke**: Before drafting Stage 3 (HLD) or Stage 4 (LLD) when the codebase, external APIs, or existing constraints require broad investigation.
  - **Constraint**: Read-only. Must return structured findings (files, constraints, risks, integration surfaces) without modifying files.
- **Reviewer** (`.agents/agents/reviewer.md`):
  - **When to invoke**: Before marking Stage 4 (LLD) or Stage 6 (Implementation) complete.
  - **Constraint**: Isolated adversarial review. Checks spec compliance (`FR-*`/`AC-*`), architectural layer boundaries, invariants, security/PII hygiene, `durationMs`/audit logging, and test coverage. Reports findings with severity (`BLOCKER`, `MAJOR`, `MINOR`).

### General Sub-Agent Governance
- Never delegate Stage 6 code edits to a sub-agent unless Stages 1–5 are approved.
- Pass exact file paths and relevant `FR-*`/`AC-*` IDs in every sub-agent prompt.
- Resolve all `BLOCKER` findings from `reviewer` before presenting Stage 6 as complete.

---

## 6. Verification & Definition of Done

A feature is **Done** only when:
1. All six SDD files in `docs/sdd/features/<NNN>-<slug>/` exist and are up to date.
2. Every `AC-*` in `01-spec.md` has passing automated tests (or explicitly documented manual verification in `06-verification-log.md`).
3. Layer boundary rules, security/PII checks, and `durationMs` + audit logging requirements pass review.
4. `06-verification-log.md` records commands run, test results, reviewer sign-off, and any residual risks or follow-ups.

### Evidence & Integrity Rule
- Agents must **never** invent unverified facts, fabricate command or test outputs, or claim unimplemented features as complete. Every verification claim must be backed by actual observed output or explicitly marked unverified/pending.
