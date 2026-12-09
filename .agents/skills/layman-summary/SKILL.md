---
name: layman-summary
description: Summarize the last implemented task, commit, or feature in plain, jargon-free English for non-technical stakeholders, focusing on what changed, why it matters, and what happens next.
---

# Layman Summary Skill

Use this skill whenever the user asks to explain or summarize the last implemented task, recent changes, or completed feature in plain, everyday language for non-technical readers (clients, product managers, leadership, or operations teams).

---

## Core Rules

- **Zero Jargon**: Avoid technical terms like API, endpoint, schema, DTO, webhook, migration, refactor, middleware, state machine, or commit SHA. If a technical concept is essential, translate it into everyday language (e.g., "backup plan if an external tool is temporarily down" instead of "circuit-breaker fallback").
- **Evidence-Based Only**: Always inspect the actual recent changes and/or SDD docs before writing. Never guess what was built or claim something is tested/live unless verified in the repo or `06-verification-log.md`.
- **Outcome Over Mechanics**: Explain *what users or the business get* and *why it matters*, not which files or functions were edited.
- **No Raw Code or File Paths**: Keep the summary clean and readable—omit file paths, symbol names, and code snippets unless the user explicitly asks for technical references.
- **Honest About Internal Work**: If the last task was purely behind-the-scenes (documentation, setup, cleanup, or internal groundwork), say so clearly and explain the practical benefit (e.g., "sets up guardrails so future changes are faster and less error-prone").

---

## Step-by-Step Procedure

1. **Identify the Last Implemented Task**:
   - Inspect the current working tree and recent git history:
     ```bash
     git status --short
     git log -n 5 --oneline
     ```
   - **Scope selection**:
     - If the user specified a task, commit, or feature folder, use that scope.
     - Otherwise, if there are uncommitted changes in the working tree, summarize those changes (`git diff` / newly added files).
     - Otherwise, summarize the most recent commit (`git show --stat HEAD` and `git show HEAD`), or the latest completed task/feature in the current conversation.
2. **Gather Business Context (When Available)**:
   - If an SDD feature folder (`docs/sdd/features/<NNN>-<slug>/`) is related to the change, read `01-spec.md` (problem & goals), `02-non-technical-design.md` (user journeys), and `06-verification-log.md` (verification/readiness status) to accurately capture the real-world purpose.
3. **Translate Changes into Plain English**:
   - Group related technical edits into 2–4 clear, user- or business-focused outcomes.
   - Identify who is affected (e.g., visitors, buyers/sellers, human agents, internal team) and how their experience improves.
   - Note any important limitations, unverified items, or things still in progress.
4. **Deliver the Summary**:
   - Format the response using the template below, keeping it concise (readable in under 60 seconds).

---

## Required Output Format

```markdown
## Plain-English Summary: <Short, Clear Title>

**In Short:** <1–2 sentence TL;DR explaining what was done and why, with zero technical jargon.>

### What Changed
- <Plain-English bullet 1>
- <Plain-English bullet 2>
- <Plain-English bullet 3 (optional)>

### Why It Matters
<2–3 sentences explaining the practical benefit for users, the team, or the business.>

### Example (Before -> After) *(include when user-facing behavior changed)*
- **Before:** <How things worked previously>
- **After:** <How things work now>

### Status & Next Steps
- **Status:** <Ready to use / Saved and verified / In progress / Needs review or testing>
- **Next:** <1–2 short bullets on what happens next, or "No further action needed.">
```
