---
name: run-tests
description: Auto-detect and execute layered test suites (unit, integration, E2E) across monorepo layers, report exact observed pass/fail outputs, and map failures to affected layers and AC-* criteria.
---

# Run Tests Skill

Use this skill whenever the user asks to run tests, verify a feature, or validate changes before committing or opening a PR.

---

## Core Rules
- **Evidence & Integrity**: Never fabricate, summarize from memory, or guess test results. Run the actual commands and report observed counts, exit codes, and failure messages.
- **No Unapproved Code Edits**: Running tests is a verification action. If tests fail, report root causes and ask before modifying code unless the user explicitly asked to fix failing tests (and Stages 1–5 are approved).

---

## Step-by-Step Procedure

1. **Detect Configured Test Runners Across the Monorepo**:
   Inspect root and layer manifests (`package.json`, `pnpm-workspace.yaml`, `pyproject.toml`, `pytest.ini`, `go.mod`, `Makefile`, `tests/`):
   - **Node / TypeScript**: `pnpm test`, `npm test`, `vitest`, `jest`, `playwright` (check root and `packages/shared`, `apps/web`, `apps/api`, `apps/ai`).
   - **Python**: `pytest tests/unit`, `pytest tests/integration`, `pytest tests/e2e`, `uv run pytest`.
   - **Go / Other**: `go test ./...`, `make test`.
   - If no test runner or test files exist yet (e.g., fresh template), state that clearly and do not pretend tests ran.

2. **Execute Layered Suites in Order** (or only the layer/suite the user requested):
   1. **Unit tests** (`tests/unit/` + `packages/shared`) — fastest feedback.
   2. **Integration tests** (`tests/integration/` + `apps/api`, `apps/ai`) — API, DB, webhook, AI contracts, `durationMs`/audit log assertions.
   3. **E2E tests** (`tests/e2e/` + `apps/web`) — full user journeys mapped to `AC-*`.

3. **Capture & Report Structured Output**:
   Provide a concise verification table:
   ```markdown
   ## Test Execution Summary
   | Suite | Layer | Command | Status | Passed / Failed / Skipped | Duration |
   | :--- | :--- | :--- | :---: | :---: | :---: |
   | Unit | `packages/shared`, `tests/unit` | `<cmd>` | PASS / FAIL | `X / Y / Z` | `...` |
   | Integration | `apps/api`, `apps/ai`, `tests/integration` | `<cmd>` | PASS / FAIL | `X / Y / Z` | `...` |
   | E2E | `apps/web`, `tests/e2e` | `<cmd>` | PASS / FAIL | `X / Y / Z` | `...` |
   ```

4. **Triage Failures (if any)**:
   - List each failing test file, test name, exact error message, and suspected root cause.
   - Identify which `FR-*` / `AC-*` / `EC-*` is impacted if an active feature SDD exists.
   - If the user is in Stage 6, offer to record the verified command output directly into `06-verification-log.md`.
