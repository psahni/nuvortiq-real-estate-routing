---
name: sdd-orchestrator
description: Master Spec-Driven Development (SDD) gatekeeper. Enforces the strict 6-stage lifecycle (Spec -> Non-Technical -> HLD -> LLD -> Plan -> Implementation) and blocks premature coding until Stages 1-5 are written and approved.
---

# SDD Orchestrator Skill

Use this skill as the **mandatory entry point** for every new project, feature request, or behavioral change in this repository.

## Core Responsibility
Enforce `AGENTS.md` so no application code (`apps/*`, `packages/*`) or test code (`tests/*`) is written before Stages 1–5 exist and are explicitly approved by the user.

---

## Step 1: Classify the Request

Determine which category the user's request falls into:
1. **New Project Initialization**: `docs/sdd/project/` still contains template placeholders.
   - Route through `docs/sdd/project/01-project-spec.md` -> `05-master-plan.md` before starting any feature.
2. **New Feature**: No matching folder exists in `docs/sdd/features/<NNN>-<slug>/`.
   - Run `./scripts/new-feature.sh <slug>` (with `--title "<Title>"` if helpful) to scaffold the feature folder.
   - Start at **Stage 1** (`spec-writer`).
3. **Existing Feature (In Progress)**: A feature folder exists in `docs/sdd/features/<NNN>-<slug>/`.
   - Inspect all 6 files in that folder to determine the current stage and approval status.
4. **Allowed Fast-Path Exception**: Typo/comment/docs-only change, lint/format-only change, or user-authorized emergency hotfix (see `AGENTS.md` §1). Confirm explicitly before bypassing gates.

---

## Step 2: Inspect Stage Gate Status

Check the active feature folder (`docs/sdd/features/<NNN>-<slug>/`) in strict order:

| Stage | Required File | Gate Check | Skill to Invoke |
| :--- | :--- | :--- | :--- |
| **1** | `01-spec.md` | Populated (no template placeholders), `FR-*`/`NFR-*`/`EC-*`/`AC-*` complete, Status = `Approved` | `spec-writer` |
| **2** | `02-non-technical-design.md` | Journeys, workflows, HITL boundaries, routing rules complete, Status = `Approved` | `design-architect` |
| **3** | `03-high-level-design.md` | Architecture diagram, layer boundaries, data flow, integrations, security/PII, observability complete, Status = `Approved` | `design-architect` |
| **4** | `04-low-level-design.md` | Schemas, API contracts, state machines, interfaces, error/fallback modes, `durationMs` + audit logging complete, Status = `Approved` | `design-architect` |
| **5** | `05-implementation-plan.md` | Atomic tasks mapped to `FR-*`/`AC-*`, file-by-file change list, test plan, rollback checks complete, Status = `Approved` | `implementation-planner` |
| **6** | Code + Tests + `06-verification-log.md` | **ONLY unlocked when Stages 1–5 are `Approved`** | `feature-implementer` |

---

## Step 3: Gate Enforcement Rules

1. **Block Premature Coding**:
   - If the user says "build X" or "implement Y" and Stages 1–5 are incomplete or unapproved, politely state which stage is currently required, scaffold the feature folder if needed, and begin the next required SDD stage.
2. **Stage-by-Stage Approval & Intermediate Stops**:
   - Complete the current stage document thoroughly and set its header status to `In Review`.
   - Present a concise summary of key decisions and open questions to the user, and **stop** for explicit confirmation at each gate:
     - Do not generate design docs (`02`, `03`, `04`) until `01-spec.md` is complete and confirmed.
     - Do not generate `05-implementation-plan.md` until `02-non-technical-design.md`, `03-high-level-design.md`, and `04-low-level-design.md` exist, align with the spec, and are confirmed.
     - Do not write or modify feature code until `05-implementation-plan.md` is explicitly approved.
   - Once the user approves, update the document header status to `Approved` with the approval date before starting the next stage.
3. **Sub-Agent Coordination**:
   - Before Stage 3 (HLD) or Stage 4 (LLD) on a non-trivial codebase, consider invoking the read-only `researcher` sub-agent (`.agents/agents/researcher.md`).
   - Before finalizing Stage 4 (LLD) and before closing Stage 6, invoke the `reviewer` sub-agent (`.agents/agents/reviewer.md`) to audit spec compliance, layer boundaries, security/PII, and observability.
4. **Handle Mid-Implementation Spec Drift**:
   - If Stage 6 reveals a missing requirement, edge case, or contract change, pause coding, update the affected SDD doc(s) (`01-spec.md`–`05-implementation-plan.md`), confirm with the user if scope/contract changed, and then resume.
