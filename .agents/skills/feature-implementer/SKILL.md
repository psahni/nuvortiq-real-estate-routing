---
name: feature-implementer
description: Guides Stage 6 (Implementation & Verification) across monorepo layers only after Stages 1-5 are approved. Enforces plan adherence, observability/audit logging, test verification, reviewer sign-off, and `06-verification-log.md` completion.
---

# Feature Implementer Skill (Stage 6)

Use this skill **ONLY after Stages 1–5 in `docs/sdd/features/<NNN>-<slug>/` exist and have Status = `Approved`**.

---

## Pre-Flight Gate Check (Mandatory)

Before touching any file in `packages/`, `apps/`, or `tests/`:
1. Confirm `01-spec.md`, `02-non-technical-design.md`, `03-high-level-design.md`, `04-low-level-design.md`, and `05-implementation-plan.md` all exist and are marked `Approved`.
2. If any file is missing, incomplete, or unapproved -> **STOP immediately** and hand back to `sdd-orchestrator`.

---

## Execution Rules

1. **Follow `05-implementation-plan.md` in Order**:
   - Execute tasks `T-01`, `T-02`, ... sequentially (starting with `packages/shared`, then `apps/api` / `apps/ai`, then `apps/web`, then `tests/`).
   - Keep changes tightly scoped to the approved file-by-file change list.
2. **Handle Spec Drift Properly**:
   - If you discover a missing edge case, incompatible interface, or requirement ambiguity during coding, **pause implementation**, update the relevant SDD doc(s), notify the user if the contract or scope changes, and then resume.
3. **Uphold Cross-Cutting Standards**:
   - **Layer Boundaries**: Zero forbidden cross-layer imports (`AGENTS.md` §2).
   - **Step Timing (`durationMs`)**: Instrument every key step, DB call, external call, and AI call with `correlationId`, `step`, `status`, and `durationMs`.
   - **Audit & Decision Logging**: Emit structured audit records for routing decisions, AI outputs/confidence, HITL escalations, and state transitions.
   - **Security & PII**: Validate boundary inputs using `packages/shared` schemas; redact PII/secrets from all logs and error responses.
   - **Error & Fallback Modes**: Implement the exact timeouts, retries, and fallbacks defined in `04-low-level-design.md`.
4. **Write & Run Layered Tests**:
   - Implement unit (`tests/unit/`), integration (`tests/integration/`), and E2E (`tests/e2e/`) tests mapped to every `AC-*` and `EC-*`.
   - Run linters, type checks, and test suites; fix all failures before proceeding to review.

---

## Isolated Review & Verification Log

1. **Invoke Reviewer**:
   - Run the `.agents/agents/reviewer.md` review against the feature's SDD docs and git diff.
   - Fix all `BLOCKER` findings (and address `MAJOR` findings or document explicit user-approved deferrals).
2. **Complete `06-verification-log.md`**:
   - Record every verification command executed and its actual pass/fail output.
   - Fill out the `AC-*` traceability matrix linking each criterion to its passing test(s).
   - Record observability/audit log verification evidence (`durationMs`, decision logs, PII check).
   - Record the reviewer verdict and any residual risks or follow-up items.
3. **Final Handoff**:
   - Present a concise summary of implemented tasks, test results, reviewer verdict, and a link to `06-verification-log.md`.
