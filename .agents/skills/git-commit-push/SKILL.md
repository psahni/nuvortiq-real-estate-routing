---
name: git-commit-push
description: Review working tree changes for secrets/PII, stage all intended files, write a clear Conventional Commit message, commit, and push to the remote branch.
---

# Git Commit & Push Skill

Use this skill whenever the user asks to commit all changes with a clean commit message and push to Git.

---

## Safety Rules
- **Secret & PII Gate**: Before staging/committing, inspect `git status` and `git diff` for `.env` files, private keys, API tokens, credentials, or raw PII. If any are found, **STOP**, do not stage or push them, and alert the user.
- **No Force Push**: Never run `git push --force` or `git push --force-with-lease` unless explicitly requested by the user.
- **Protected Branch Awareness**: If on `main`/`master` and pushing feature code, confirm intent if the repo uses PR-only workflows (proceed directly if the user explicitly asked to push to the current branch).

---

## Step-by-Step Procedure

1. **Inspect Status & Diff**:
   ```bash
   git status --short --branch
   git diff --stat
   ```
   - If there are no changes to commit, check if local commits are ahead of upstream (`git status -sb`) and only push if ahead; otherwise report "Working tree clean — nothing to commit or push."
2. **Pre-Commit Safety Scan**:
   - Verify no sensitive files (`.env`, `*.pem`, `*.key`, credentials, build artifacts) are untracked or staged.
   - Confirm SDD traceability if feature code was modified (check if `06-verification-log.md` is updated when applicable).
3. **Stage Changes**:
   ```bash
   git add -A
   git diff --cached --stat
   ```
4. **Compose a Clean Conventional Commit Message**:
   - Format: `<type>(<optional-scope>): <concise imperative summary>`
   - Common types: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `ci`, `perf`.
   - Include a concise bulleted body when multiple areas changed, referencing the SDD feature ID (e.g., `001-user-auth`) if applicable.
5. **Commit & Push**:
   ```bash
   git commit -m "<subject>" -m "<optional body>"
   ```
   - Check if upstream is configured (`git rev-parse --abbrev-ref --symbolic-full-name @{u}`):
     - If set: `git push`
     - If not set: `git push -u origin <current-branch>`
6. **Report Result**:
   - Show the commit SHA, commit message subject, branch pushed, and remote URL.
