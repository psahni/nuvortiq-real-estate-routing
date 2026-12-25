# About

A real estate AI assistant that answers property questions using only approved documents, qualifies buyers and sellers, and passes complex or urgent enquiries to the right human agent.

---

# Description (Clear & Simple)

`nuvortiq-real-estate-routing` is a real estate enquiry assistant built to give visitors accurate answers and connect serious leads with the right team member. Instead of guessing when it doesn't know something, the assistant relies only on approved property documents, asks a few helpful questions to understand what a buyer, seller, or partner needs, and hands off high-priority or complex conversations to a human agent with a clear summary. It also connects smoothly to external tools (like CRMs, calendars, and alerts) and keeps track of how quickly each step runs.

---

# How to Run Locally

### Prerequisites
- Node.js `>= 20` and `npm`

### 1. Install Dependencies
```bash
npm install
```

### 2. Start the Backend API & Frontend UI (Two Terminals)

**Terminal 1 — Backend API** (`http://127.0.0.1:3001`):
```bash
npm run dev --workspace=@nuvortiq/api
```

**Terminal 2 — Frontend Web App** (`http://127.0.0.1:5173`):
```bash
npm run dev --workspace=@nuvortiq/web
```

Open **http://127.0.0.1:5173** in your browser.
- Use **Visitor** mode to test grounded FAQs, lead qualification, and specialist handoffs (open **Demo & Diagnostics** in the top-right header for preset scenarios, replay, and step timings).
- Switch to **Operator** mode and enter one of the seeded local dev Bearer tokens:
  - `dev-agent-token` (`AGENT` — can view and Claim/Resolve/Override escalations)
  - `dev-admin-token` (`ADMIN` — full operator access)
  - `dev-viewer-token` (triggers `403 Forbidden` to verify RBAC)

### 3. Run Tests, Typecheck & Production Build

```bash
# Run all unit & integration tests
npm test

# Run unit or integration suites individually
npm run test:unit
npm run test:integration

# Typecheck all workspaces (shared, ai, api, web)
npm run typecheck

# Build & preview the web app for production (http://127.0.0.1:4173)
npm run build --workspace=@nuvortiq/web
npm run preview --workspace=@nuvortiq/web
```

---

# Spec-Driven Development (SDD) Monorepo Base Template

A reusable, agent-agnostic **Spec-Driven Development (SDD)** monorepo template designed for applications, AI workflows, and testing projects built with AI coding agents (**Antigravity**, **Gemini CLI**, **Claude Code**, or **Cursor**).

This template enforces a strict **6-stage lifecycle** so coding agents never jump straight into writing code before specifications, non-technical designs, technical architecture (HLD/LLD), and atomic implementation plans are written and approved.

---

## The 6-Stage SDD Lifecycle

| Stage | Artifact | Purpose |
| :--- | :--- | :--- |
| **1. Specification** | `01-spec.md` | Business problem, personas, `FR-*`, `NFR-*`, `EC-*`, out-of-scope boundaries, and testable `AC-*`. |
| **2. Non-Technical Design** | `02-non-technical-design.md` | Plain-language user journeys, stakeholder workflows, role interactions, HITL boundaries, and routing/decision rules. |
| **3. High-Level Design (HLD)** | `03-high-level-design.md` | System context, architecture diagram, monorepo layer boundaries, data flow, integrations/webhooks, security/PII, and observability hooks. |
| **4. Low-Level Design (LLD)** | `04-low-level-design.md` | Data schemas/models, API contracts, state machines, module interfaces, error/fallback modes, `durationMs` step timing, and audit logging. |
| **5. Implementation Plan** | `05-implementation-plan.md` | Ordered atomic tasks mapped to `FR-*`/`AC-*`, file-by-file change list across layers, verification/test plan, and rollback checks. |
| **6. Implementation & Verification** | Code + Tests + `06-verification-log.md` | Executed **only** after Stages 1–5 are approved. Verifies every `AC-*`, runs tests, and records reviewer sign-off. |

---

## Repository Structure

```text
.
├── AGENTS.md                                   # Master operating contract, SDD gates & sub-agent rules
├── GEMINI.md                                   # Gemini pointer & behavioral rules referencing AGENTS.md
├── README.md                                   # How to clone, initialize a new project & run SDD
├── .agents/
│   ├── agents/                                 # Targeted sub-agent role definitions
│   │   ├── reviewer.md                         # Isolated invariant, security/PII & spec-compliance reviewer
│   │   └── researcher.md                       # Isolated codebase/constraint researcher before HLD/LLD
│   └── skills/
│       ├── sdd-orchestrator/SKILL.md           # Enforces Stages 1 -> 6 gates; blocks premature coding
│       ├── spec-writer/SKILL.md                # Guides Stage 1 feature/project specs
│       ├── design-architect/SKILL.md           # Guides Stages 2, 3 & 4 (Non-Technical, HLD & LLD)
│       ├── implementation-planner/SKILL.md     # Guides Stage 5 task breakdown & test mapping
│       ├── feature-implementer/SKILL.md        # Guides Stage 6 coding across layers & verification
│       ├── git-sync-main/SKILL.md              # Safely checkout and sync local main with origin
│       ├── git-commit-push/SKILL.md            # Secret-checked stage, Conventional Commit & push
│       ├── git-create-pr/SKILL.md              # Create an SDD-traceable Pull Request via gh CLI
│       ├── run-tests/SKILL.md                  # Run layered unit, integration & E2E test suites
│       ├── lint-and-grammar/SKILL.md           # Run ESLint/linters/typechecks + prose grammar checks
│       ├── code-reviewer/SKILL.md              # Adversarial code review for diffs, PRs & Stage 6
│       ├── ac-matcher/SKILL.md                 # Verify 1:1 AC-*/FR-*/EC-* match against code & tests
│       ├── security-check/SKILL.md             # Audit secrets, PII, authz, injection & AI safety
│       ├── layman-summary/SKILL.md             # Summarize the last implemented task in plain English
│       └── interviewer/SKILL.md                # 5-question technical interview on recent changes, features, or keywords
├── apps/
│   ├── web/                                    # Frontend layer (UI, portals, widgets, dashboards)
│   ├── api/                                    # Backend layer (APIs, domain/routing logic, DB & webhooks)
│   └── ai/                                     # AI layer (retrieval, classification, grounding, prompts/agents)
├── packages/
│   └── shared/                                 # Shared types, schemas, event contracts & common helpers
├── tests/                                      # Layered tests (unit, integration & E2E suites)
├── docs/
│   ├── sdd/
│   │   ├── project/                            # Project-level baseline docs (01 through 05)
│   │   └── features/                           # Per-feature SDD folders (000-template-feature + numbered features)
│   └── handover/
│       └── solution-handover-template.md       # Client-ready architecture & handover doc template
├── scripts/
│   └── new-feature.sh                          # Scaffolds docs/sdd/features/<NNN>-<slug>/ from template
└── .gitignore
```

---

## Quick Start: Starting a New Project

### 1. Clone & Detach Template History
```bash
git clone <this-repo-url> my-new-project
cd my-new-project
rm -rf .git
git init
git add .
git commit -m "chore: initialize SDD monorepo from base template"
```

### 2. Initialize Project-Level Baseline (One-Time per Project)
Open the repository in your AI coding agent and prompt:

> "Initialize the project-level SDD baseline in `docs/sdd/project/` for `<project description>`. Start with Stage 1 (`01-project-spec.md`) and wait for my approval before moving to Stage 2."

Complete and approve:
1. `docs/sdd/project/01-project-spec.md`
2. `docs/sdd/project/02-non-technical-design.md`
3. `docs/sdd/project/03-high-level-design.md`
4. `docs/sdd/project/04-low-level-design.md`
5. `docs/sdd/project/05-master-plan.md`

### 3. Add Your First Feature
Scaffold a numbered feature folder using the helper script:

```bash
./scripts/new-feature.sh user-authentication
# Creates: docs/sdd/features/001-user-authentication/
```

You can also pass an explicit title or number:
```bash
./scripts/new-feature.sh --title "Document Ingestion Pipeline" doc-ingestion
./scripts/new-feature.sh --number 010 billing-webhooks
```

### 4. Run the SDD Lifecycle with Your AI Coding Agent
Prompt your agent:

> "Let's build feature `001-user-authentication`. Follow `AGENTS.md` and `sdd-orchestrator` starting at Stage 1."

The agent will:
1. Draft `01-spec.md` -> pause for your approval.
2. Draft `02-non-technical-design.md`, `03-high-level-design.md`, and `04-low-level-design.md` -> pause for your approval.
3. Draft `05-implementation-plan.md` -> pause for your approval.
4. Implement code across `packages/shared`, `apps/api`, `apps/ai`, `apps/web`, and `tests/`, run verification, invoke the `reviewer` checklist, and complete `06-verification-log.md`.

### 5. Client / Production Handover
When ready to deliver or hand over the project, copy and populate [`docs/handover/solution-handover-template.md`](./docs/handover/solution-handover-template.md).

---

## Multi-Agent Tool Compatibility

- **Antigravity / Gemini CLI**: Automatically reads `GEMINI.md` -> `AGENTS.md`, and discovers `.agents/skills/*/SKILL.md` and `.agents/agents/*.md`.
- **Claude Code**: Point `CLAUDE.md` (if added) to `@AGENTS.md`, or reference `AGENTS.md` directly.
- **Cursor**: Reads `AGENTS.md` automatically in modern versions (or reference it from `.cursor/rules/`).

---

## Tech Stack Agnostic by Design
This base repository intentionally ships **without** locking you into a specific framework (Next.js, React, FastAPI, NestJS, Go, LangGraph, etc.). Choose your stack during **Project Stage 3 (HLD)** and initialize your package managers (`pnpm`/`npm`/`uv`/`poetry`/`go.mod`) inside `apps/*` and `packages/shared` during **Project Stage 5 / Feature 001**.
