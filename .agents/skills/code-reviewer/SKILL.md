---
name: code-reviewer
description: Perform an adversarial, structured code review of a git diff, branch, or feature against SDD specs, monorepo layer boundaries, observability (`durationMs` + audit logs), error/fallback modes, and test quality.
---

# Code Reviewer Skill

Use this skill to review a branch, PR, staged diff, or Stage 6 feature implementation. For independent Stage 4/6 sign-off, this skill aligns with `.agents/agents/reviewer.md`.

---

## Core Rules
- **Read-Only by Default**: Do not silently modify code during a review. Report findings with exact file paths, line numbers, severity, and concrete fixes.
- **Evidence-Based**: Every finding must cite an exact file/line or diff hunk. Never invent issues or claim checks passed without inspecting the code.

---

## Review Scope & Checklist

1. **Gather Target Diff & Context**:
   - Inspect `git diff` / `git diff origin/main...HEAD` (or user-specified files).
   - Locate the active feature SDD (`docs/sdd/features/<NNN>-<slug>/01-spec.md`, `04-low-level-design.md`, `05-implementation-plan.md`) if present.
2. **Correctness & Edge Cases**:
   - Logic bugs, null/undefined handling, race conditions, idempotency, off-by-one errors, unhandled promise rejections.
   - Verify all `EC-*` edge cases and error/fallback modes from `04-low-level-design.md` are implemented.
3. **Monorepo Layer Boundaries (`AGENTS.md` §2)**:
   - `apps/web` must not import `apps/api` or `apps/ai` internals.
   - `apps/ai` must not directly mutate backend transactional tables or bypass `apps/api` authz.
   - `packages/shared` must have zero dependencies on `apps/*`.
4. **Observability & Auditability (`AGENTS.md` §3)**:
   - Key workflow steps, DB queries, external calls, and AI calls emit `correlationId`, `step`, `status`, and `durationMs`.
   - Routing, AI classification/confidence, HITL escalations, and state transitions emit structured audit logs.
5. **Security & PII Hygiene**:
   - No secrets/PII in logs or responses; boundary schema validation via `packages/shared`; server-side authz in `apps/api`.
6. **Maintainability & Test Quality**:
   - Scope stays within `05-implementation-plan.md` (no unapproved scope creep).
   - Tests assert real behavior (happy paths + error/fallback paths), not tautological mocks.

---

## Required Output Format

```markdown
## Code Review Report
- **Scope**: `<branch / diff / feature-id>`
- **Verdict**: `APPROVE` | `APPROVE WITH MINOR NOTES` | `REQUEST CHANGES (BLOCKERS PRESENT)`

### Findings
| ID | Severity | Category | Location | Issue | Recommended Fix |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CR-01` | `BLOCKER` / `MAJOR` / `MINOR` | Bug / Boundary / Security / Observability / Spec / Tests | `path/to/file:line` | Clear explanation | Concrete fix |

### Summary Checklist
- [ ] Zero `BLOCKER` findings
- [ ] Layer boundaries respected
- [ ] `durationMs` & audit logging present
- [ ] Security & PII hygiene verified
- [ ] Tests cover happy & failure paths
```
