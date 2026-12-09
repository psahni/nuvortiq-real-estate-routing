---
name: security-check
description: Audit the codebase or active diff for hardcoded secrets, PII leakage in logs/errors, missing boundary validation, authn/authz gaps, webhook/API flaws, AI prompt-injection/data-leakage risks, and dependency vulnerabilities.
---

# Security & PII Check Skill

Use this skill to perform a focused security, privacy, and PII hygiene audit before committing, opening a PR, or signing off Stage 4 (LLD) / Stage 6 (Implementation).

---

## Audit Checklist

### 1. Secrets & Credentials Hygiene
- Scan tracked files and `git diff` for API keys, bearer tokens, private keys (`BEGIN .* PRIVATE KEY`), database URLs with credentials, `.env` files, or high-entropy hardcoded secrets.
- Verify `.gitignore` excludes `.env`, `.env.*`, `*.pem`, `*.key`, and `secrets/`.

### 2. PII & Sensitive Data Protection
- Inspect logging statements (`console.log`, structured loggers, audit events, error handlers) across `apps/web`, `apps/api`, and `apps/ai` to confirm **no raw PII** (emails, phone numbers, SSNs, tokens, full request payloads with user data) is logged or leaked in stack traces/error responses.
- Verify PII redaction/masking before sending user data to external LLM providers.

### 3. Input Validation & Injection Defenses
- Confirm all external inputs (HTTP bodies/params, webhooks, external API/AI outputs) are validated at system boundaries using schemas from `packages/shared`.
- Check for SQL/NoSQL injection (must use parameterized queries/ORM bindings), command injection (`exec`/`spawn` with unsanitized input), path traversal, SSRF, and XSS (`dangerouslySetInnerHTML`, unsanitized HTML rendering).

### 4. Authentication, Authorization & Webhook Security
- Verify server-side authn and least-privilege authz checks are enforced in `apps/api` (never relying solely on frontend UI hiding or prompt instructions).
- Verify inbound webhooks validate cryptographic signatures (e.g., HMAC + constant-time comparison + replay/timestamp checks) and enforce idempotency.
- Verify CORS, rate limiting, and secure cookie/header defaults where applicable.

### 5. AI Layer Safety (`apps/ai`)
- Check for prompt-injection defenses (clear separation of system instructions vs. untrusted user/retrieved content).
- Confirm LLM outputs are validated against strict schemas before downstream actions, and never directly trigger privileged mutations or bypass `apps/api` authorization.
- Verify tenant/user scoping on all vector/knowledge retrieval queries.

### 6. Dependency Vulnerability Audit (when package manifests exist)
- Run installed package audit tools if present (e.g., `pnpm audit`, `npm audit`, `pip-audit`, `govulncheck`) and report observed results (or mark `N/A — no package manifests configured yet`).

---

## Required Output Format

```markdown
## Security & PII Audit Report
- **Scope**: `<repo / branch / feature-id>`
- **Verdict**: `PASS` | `PASS WITH ADVISORY NOTES` | `FAIL (CRITICAL / HIGH FINDINGS)`

### Findings
| ID | Severity | Category | Location | Issue | Remediation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `SEC-01` | `CRITICAL` / `HIGH` / `MEDIUM` / `LOW` | Secrets / PII / Authz / Injection / AI Safety / Deps | `path/to/file:line` | Clear description | Concrete fix |

### Checklist Summary
- [ ] Zero hardcoded secrets or committed `.env` files
- [ ] Zero raw PII in logs, audit trails, or error responses
- [ ] Boundary validation & server-side authz enforced
- [ ] AI layer isolation & prompt-injection guards checked
- [ ] Dependency audit run (or `N/A`)
```
