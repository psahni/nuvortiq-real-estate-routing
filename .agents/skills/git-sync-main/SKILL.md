---
name: git-sync-main
description: Safely checkout the default main branch, fetch latest changes from origin, and fast-forward/sync local main without losing uncommitted work.
---

# Git Sync Main Skill

Use this skill whenever the user asks to checkout and sync `main` (or the repository's default branch) with `origin`.

---

## Safety Rules
- **Never discard uncommitted changes** (`git reset --hard`, `git checkout -- .`, `git clean -fd`) without explicit user confirmation.
- **Never force-push or rewrite shared history**.
- If the working tree has uncommitted changes, stop and ask the user whether to stash them (`git stash push -u -m "wip before sync-main"`) or commit them first.

---

## Step-by-Step Procedure

1. **Inspect Current State**:
   ```bash
   git status --short --branch
   git remote -v
   ```
   - Detect the default branch name (`main` or `master`, via `git symbolic-ref refs/remotes/origin/HEAD` or fallback to `main`).
2. **Guard Uncommitted Changes**:
   - If `git status --porcelain` is non-empty, report the modified/untracked files and ask the user whether to stash them before switching branches (unless the user already asked to stash).
3. **Fetch & Checkout Default Branch**:
   ```bash
   git fetch origin --prune
   git checkout <default-branch>
   ```
4. **Fast-Forward Sync**:
   ```bash
   git pull --ff-only origin <default-branch>
   ```
   - If `--ff-only` fails because local `<default-branch>` has diverged from `origin/<default-branch>`, **STOP**, show `git log --oneline --graph --left-right HEAD...origin/<default-branch>`, and ask the user how they want to reconcile (rebase, merge, or reset).
5. **Report Result**:
   - Output the synced branch name, latest commit SHA + subject (`git log -1 --oneline`), and whether a stash was created or popped.
