---
name: spec-writer
description: Guides Stage 1 (Specification) for projects (`docs/sdd/project/01-project-spec.md`) and features (`docs/sdd/features/<NNN>-<slug>/01-spec.md`), producing structured FR-*, NFR-*, EC-*, out-of-scope boundaries, and testable AC-*.
---

# Spec Writer Skill (Stage 1)

Use this skill to author or refine **Stage 1 — Specification**.

## Goal
Define **what** must be built and **why**, with zero ambiguity and zero premature implementation details, so every downstream design, code change, and test can be traced back to stable IDs.

---

## Mandatory Sections & Quality Bar

1. **Metadata & Status**:
   - Feature/Project ID, title, owner, date, status (`Draft` -> `In Review` -> `Approved`), and links to related docs.
2. **Business Problem & Goals**:
   - Clear problem statement, measurable success metrics/KPIs, and why this matters now.
3. **Target Users & Personas**:
   - Who interacts with the system (end users, operators, admins, automated systems) and their goals/permissions.
4. **Functional Requirements (`FR-*`)**:
   - Numbered, atomic, unambiguous (`FR-01`, `FR-02`, ...).
   - Each requirement states actor, action, expected outcome, and priority (`Must`, `Should`, `Could`).
   - Avoid vague words like "fast", "intuitive", "robust", or "handle properly".
5. **Non-Functional Requirements (`NFR-*`)**:
   - Numbered (`NFR-01`, ...), covering measurable targets for latency (e.g., p95 `durationMs` budget), throughput, availability, security/privacy/PII, compliance, and auditability.
6. **Edge Cases & Failure Scenarios (`EC-*`)**:
   - Numbered (`EC-01`, ...), covering empty/malformed inputs, duplicate events/idempotency, upstream timeouts, AI low-confidence/hallucination/refusal cases, permission denials, and partial failures.
7. **Out-of-Scope Boundaries**:
   - Explicit list of what this project/feature will **not** do to prevent scope creep.
8. **Testable Acceptance Criteria (`AC-*`)**:
   - Numbered (`AC-01`, ...), written in verifiable `Given / When / Then` format.
   - Every `Must`-priority `FR-*` and critical `EC-*` must map to at least one `AC-*`.
9. **Open Questions & Assumptions**:
   - Surface any ambiguities for the user rather than guessing silently.

---

## Workflow

1. Read existing `docs/sdd/project/01-project-spec.md` (if authoring a feature spec) so feature requirements align with project goals and boundaries.
2. Populate the Stage 1 template completely (remove all placeholder guidance).
3. Self-check:
   - Are all IDs (`FR-*`, `NFR-*`, `EC-*`, `AC-*`) sequential and unique?
   - Is every `AC-*` objectively testable?
   - Are out-of-scope items explicitly called out?
   - Are there any technical implementation details that belong in Stage 3/4 instead?
4. Set status to `In Review`, summarize key requirements and open questions for the user, and **wait for explicit approval** before proceeding to Stage 2.
