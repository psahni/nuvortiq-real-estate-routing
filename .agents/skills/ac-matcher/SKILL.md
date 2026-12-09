---
name: ac-matcher
description: Verify 1:1 traceability between Acceptance Criteria (`AC-*`), Functional Requirements (`FR-*`), and Edge Cases (`EC-*`) in `01-spec.md` against actual code, automated tests, and `06-verification-log.md`.
---

# Acceptance Criteria Matcher Skill

Use this skill to audit whether an implementation **completely and verifiably satisfies** every Acceptance Criterion (`AC-*`), Functional Requirement (`FR-*`), and Edge Case (`EC-*`) defined in Stage 1 (`01-spec.md`).

---

## Core Rules
- **Zero Assumptions**: Mark an `AC-*` as `MET` **only** when you have verified both (1) the implementing code path and (2) an actual passing automated test (or explicitly documented manual verification in `06-verification-log.md`).
- **Flag Scope Creep**: Also flag implemented behavior that violates or goes beyond the **Out-of-Scope Boundaries** in `01-spec.md`.

---

## Step-by-Step Procedure

1. **Load the Spec & Plan**:
   - Read `docs/sdd/features/<NNN>-<slug>/01-spec.md` (extract every `FR-*`, `NFR-*`, `EC-*`, `AC-*`, and Out-of-Scope item).
   - Read `05-implementation-plan.md` and `06-verification-log.md`.
2. **Trace Every `AC-*` End-to-End**:
   For each `AC-*` (`Given / When / Then`):
   - Locate the exact code file(s) and symbol(s) implementing the behavior across `packages/shared`, `apps/api`, `apps/ai`, and `apps/web`.
   - Locate the exact test file(s) and test case(s) in `tests/unit/`, `tests/integration/`, or `tests/e2e/` that assert the `Then` condition.
   - Check whether the test was executed and passed (run it if needed and permitted, or mark `UNVERIFIED` if not executed).
3. **Trace Every `FR-*`, `NFR-*`, and `EC-*`**:
   - Confirm no `Must`-priority `FR-*` or critical `EC-*` was missed.
   - Confirm `NFR-*` items (latency `durationMs` logging, PII redaction, audit trail) have concrete implementation and verification evidence.
4. **Check Out-of-Scope Compliance**:
   - Inspect `git diff` against the Out-of-Scope section in `01-spec.md` and flag any unintended additions.

---

## Required Output Format

```markdown
## Acceptance Criteria Match Report — `<NNN>-<slug>`
- **Overall Status**: `ALL AC MET` | `GAPS FOUND` | `PENDING VERIFICATION`

### 1. Acceptance Criteria (`AC-*`) Matrix
| AC ID | Mapped `FR-*`/`EC-*` | Implementing Code (`file:symbol`) | Test Coverage (`test file:case`) | Status |
| :--- | :--- | :--- | :--- | :---: |
| `AC-01` | `FR-01` | `apps/api/...` | `tests/integration/...` | `MET` / `PARTIAL` / `MISSING` / `UNVERIFIED` |

### 2. Unmapped or Missing `FR-*` / `NFR-*` / `EC-*`
- List any requirement lacking implementation or test coverage (or `None`).

### 3. Out-of-Scope / Spec Drift Check
- List any behavior outside `01-spec.md` (or `None`).

### 4. Recommended Next Actions
- Concrete steps to close any `MISSING`, `PARTIAL`, or `UNVERIFIED` items before closing Stage 6.
```
