---
name: lint-and-grammar
description: Run code linters, formatters, and typecheckers (ESLint, Prettier, TypeScript, Ruff/Mypy, Markdownlint) plus a prose grammar, clarity, and spelling check on SDD docs and user-facing copy.
---

# Lint & Grammar Check Skill

Use this skill to check code quality (ESLint, formatting, static analysis, typechecks) and prose quality (grammar, spelling, clarity, and markdown hygiene in docs, SDD specs, and UI copy).

---

## Step 1: Code Linting, Formatting & Typechecking

Auto-detect configured tools in the repository (`package.json`, `.eslintrc*`, `eslint.config.*`, `tsconfig.json`, `pyproject.toml`, `.ruff.toml`, `.markdownlint*`) and run what is installed:

1. **JavaScript / TypeScript**:
   - ESLint: `pnpm lint` / `npm run lint` / `npx eslint .`
   - Prettier: `npx prettier --check .` (if configured)
   - TypeScript: `pnpm typecheck` / `npx tsc --noEmit`
2. **Python**:
   - Ruff: `ruff check .` and `ruff format --check .`
   - Typecheck: `mypy .` or `pyright` (if configured)
3. **Shell Scripts** (e.g., `scripts/*.sh`):
   - `bash -n scripts/*.sh` and `shellcheck scripts/*.sh` (if installed)
4. **Monorepo Layer Boundary Check**:
   - Verify no forbidden cross-layer imports exist (`apps/web` importing `apps/api` or `apps/ai`, `packages/shared` importing `apps/*`, etc. per `AGENTS.md` §2).

> **Evidence Rule**: If a linter (such as ESLint) is not installed/configured yet in a newly cloned repo, report `Not configured` clearly instead of pretending it passed.

---

## Step 2: Grammar, Spelling & Documentation Clarity Check

Inspect changed markdown files (`README.md`, `AGENTS.md`, `docs/sdd/**/*.md`, `docs/handover/*.md`) and user-facing UI/error strings for:
1. **Grammar & Spelling**: Typos, subject-verb agreement, broken sentences, inconsistent tense.
2. **SDD Spec Clarity**: Flag ambiguous/untestable wording in `01-spec.md` (e.g., "fast", "user-friendly", "robust", "etc.") and unreplaced template placeholders (`<...>`, `{{...}}`).
3. **Markdown Hygiene**: Broken relative links, malformed tables, unclosed code fences, inconsistent heading levels.

---

## Step 3: Output Format

Report findings concisely:

```markdown
## Lint & Grammar Report

### 1. Automated Code Checks
| Check | Command | Status | Issues |
| :--- | :--- | :---: | :--- |
| ESLint / JS-TS Lint | `<cmd or Not configured>` | PASS / FAIL / N/A | ... |
| Typecheck | `<cmd or Not configured>` | PASS / FAIL / N/A | ... |
| Python Lint | `<cmd or Not configured>` | PASS / FAIL / N/A | ... |
| Shell Syntax | `bash -n scripts/*.sh` | PASS / FAIL | ... |

### 2. Grammar, Spelling & Copy Issues
| File & Line | Type | Current Text | Suggested Fix |
| :--- | :--- | :--- | :--- |
| `path/to/file:line` | Spelling / Grammar / Ambiguity | `...` | `...` |
```

- Ask before auto-fixing (`eslint --fix` or prose edits) unless the user explicitly requested auto-fixes.
