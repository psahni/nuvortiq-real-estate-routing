# GEMINI.md — Gemini Agent Behavioral Contract

This repository uses **Spec-Driven Development (SDD)**.
Your authoritative operating instructions are defined in [`AGENTS.md`](./AGENTS.md). **Read and follow `AGENTS.md` in full before taking any action.**

---

## Non-Negotiable Behavioral Rules

1. **Always Check SDD Stage First**:
   - Before writing or editing any code in `apps/`, `packages/`, or `tests/`, verify that the active feature has completed and user-approved artifacts for **Stages 1 through 5** in `docs/sdd/features/<NNN>-<slug>/` (and that `docs/sdd/project/` is initialized for the project).
   - If any stage is missing or unapproved, **do not write application code**. Load `.agents/skills/sdd-orchestrator/SKILL.md` and guide the user through the next required stage.

2. **Load the Right Skill for Each Stage**:
   - Gatekeeping & lifecycle routing: `.agents/skills/sdd-orchestrator/SKILL.md`
   - Stage 1 (Specs): `.agents/skills/spec-writer/SKILL.md`
   - Stages 2–4 (Non-Technical, HLD, LLD): `.agents/skills/design-architect/SKILL.md`
   - Stage 5 (Implementation Plan): `.agents/skills/implementation-planner/SKILL.md`
   - Stage 6 (Code, Tests & Verification): `.agents/skills/feature-implementer/SKILL.md`

3. **Respect Monorepo Layer Boundaries**:
   - `apps/web` (Frontend), `apps/api` (Backend), `apps/ai` (AI Layer), and `packages/shared` (Shared Contracts).
   - Never bypass `packages/shared` contracts or cross-import internal modules between `apps/*`.

4. **Enforce Observability, Auditability & Security**:
   - Every LLD and implementation must include step-level `durationMs` timing, structured audit/decision logging, explicit error/fallback modes, and zero PII/secret leakage.

5. **Use Targeted Sub-Agents When Helpful**:
   - Use `.agents/agents/researcher.md` (read-only) to gather codebase/API constraints before HLD/LLD.
   - Use `.agents/agents/reviewer.md` to audit LLD and Stage 6 code against `FR-*`, `AC-*`, security/PII rules, and layer invariants.

6. **Stop and Ask on Ambiguity**:
   - Never silently invent business rules, routing thresholds, security policies, or out-of-scope features. Surface open questions in the current stage document and wait for user confirmation.
