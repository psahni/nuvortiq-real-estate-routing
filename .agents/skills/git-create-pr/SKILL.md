---
name: git-create-pr
description: Prepare and open a clean, SDD-traceable Pull Request using GitHub CLI (`gh pr create`), linking specs, AC-* verification status, test results, and reviewer sign-off.
---

# Git Create PR Skill

Use this skill when the user asks to create a Pull Request (PR) for the current feature or branch.

---

## Pre-Flight Checks

1. **Verify Branch & Remote State**:
   ```bash
   git status --short --branch
   git rev-parse --abbrev-ref HEAD
   ```
   - Ensure you are **not** on `main`/`master`. If on `main`, stop and ask whether to create a feature branch first.
   - Ensure all intended changes are committed and pushed (`git push -u origin <branch>`).
2. **Inspect Commits & Diff Against Base Branch**:
   ```bash
   git log --oneline origin/main..HEAD
   git diff --stat origin/main...HEAD
   ```
3. **Check SDD Artifacts (if feature branch)**:
   - Identify any active feature folder in `docs/sdd/features/<NNN>-<slug>/`.
   - Check `01-spec.md` (`FR-*`/`AC-*`) and `06-verification-log.md` for verified test results and reviewer verdict.
   - **Evidence Rule**: Never claim tests passed or `AC-*` are verified unless actually observed or recorded in `06-verification-log.md`.

---

## PR Body Template

Construct a concise, structured PR description:

```markdown
## Summary
- <What changed and why (2-4 bullets)>

## SDD Traceability
- **Feature**: `<NNN>-<slug>` (or `N/A — docs/chore`)
- **Spec**: `docs/sdd/features/<NNN>-<slug>/01-spec.md`
- **Plan**: `docs/sdd/features/<NNN>-<slug>/05-implementation-plan.md`
- **Verification Log**: `docs/sdd/features/<NNN>-<slug>/06-verification-log.md`

## Changes by Layer
- `packages/shared`: ...
- `apps/api`: ...
- `apps/ai`: ...
- `apps/web`: ...
- `tests/`: ...

## Verification & Checks
- [ ] Unit / Integration / E2E tests: `<exact command & observed result, or Pending>`
- [ ] Lint & typecheck: `<exact command & observed result, or Pending>`
- [ ] Security & PII check: `<passed / notes>`
- [ ] Acceptance Criteria (`AC-*`) matched: `<list or N/A>`

## Rollback / Risk Notes
- <Any migration, feature flag, or rollback note>
```

---

## Create PR Execution

1. Check if GitHub CLI is available and authenticated:
   ```bash
   gh auth status
   ```
2. If authenticated, create the PR (use `--draft` if requested or if verification is still pending):
   ```bash
   gh pr create --base main --title "<Conventional Title>" --body "<PR Body>"
   ```
3. If `gh` is unavailable or unauthenticated, output the exact PR title, formatted PR body, and remote compare URL so the user can open it in one click.
4. Return the created PR URL and a brief summary.
