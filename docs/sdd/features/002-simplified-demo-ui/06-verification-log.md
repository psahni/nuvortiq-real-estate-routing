# Verification Log (Stage 6) — 002-simplified-demo-ui: Simplified Stakeholder Demo UI

- **Feature ID**: `002-simplified-demo-ui`
- **Status**: `Complete`
- **Verified Date**: `2026-12-25`
- **Spec / Plan Refs**: [`01-spec.md`](./01-spec.md), [`04-low-level-design.md`](./04-low-level-design.md), [`05-implementation-plan.md`](./05-implementation-plan.md)

---

## 1. Commands Executed & Observed Outputs

| Command | Result | Observed Output Summary |
| :--- | :---: | :--- |
| `npm run typecheck` | **PASS** | `tsc --noEmit` succeeded with 0 errors across `@nuvortiq/shared`, `@nuvortiq/ai`, `@nuvortiq/api`, and `@nuvortiq/web`. |
| `npm run test:unit` | **PASS** | `Test Files 14 passed (14)`, `Tests 83 passed (83)` (includes `web-chat-widget.test.ts`, `web-operator-queue.test.ts`, `web-api-client.test.ts`, and `layer-boundaries.test.ts`). |
| `npm run test:integration` | **PASS** | `Test Files 6 passed (6)`, `Tests 22 passed (22)` in `317ms` (includes `web-client.integration.test.ts`, `turns.integration.test.ts`, and `operator.integration.test.ts`). |
| `npm run build --workspace=apps/web` | **PASS** | `vite build` transformed 24 modules and produced `dist/index.html` (`1.02 kB`), `dist/assets/index-DK1P6YFr.css` (`19.16 kB`), `dist/assets/index-CR_mrCVN.js` (`102.33 kB`) in `110ms`. |

---

## 2. Acceptance Criteria (`AC-*`) Traceability Matrix

| AC ID | Mapped `FR-*` / `EC-*` | Verification Evidence | Status |
| :--- | :--- | :--- | :---: |
| `AC-01` | `FR-01`, `FR-02` | `main.ts` renders minimal top header (`Nuvortiq`, `Visitor`/`Operator`, `Demo & Diagnostics`, `New Session`); `tests/unit/web-chat-widget.test.ts` confirms `diagnosticsOpen === false` by default and zero raw `sess-` IDs or drawer markup in initial HTML. | **PASS** |
| `AC-02` | `FR-02`, `FR-07` | `tests/unit/web-chat-widget.test.ts` confirms expanded drawer (`diagnosticsOpen: true`) renders `data-testid="diagnostics-drawer"`, `sess-ui-1`, `Replay Last Turn`, scenario presets (`Grounded FAQ (Skyline Amenities)`), and step timing breakdown (`Validate & Dedupe`). | **PASS** |
| `AC-03` | `FR-03` | `tests/unit/web-chat-widget.test.ts` confirms `ANSWER_GROUNDED` renders `Verified Answer` (`data-action="ANSWER_GROUNDED"`) and omits routine `data-priority="NURTURE"` pills on grounded FAQs. | **PASS** |
| `AC-04` | `FR-03`, `FR-04`, `EC-02` | `tests/unit/web-chat-widget.test.ts` confirms `ESCALATE_TO_HUMAN` + `HOT` renders `Specialist Handoff` + `High Priority`, `Protected` contact badge, and contains zero raw email (`secret.buyer@example.com`) or phone (`+91-9876543210`) in closed or open drawer HTML. | **PASS** |
| `AC-05` | `FR-04`, `NFR-05` | `tests/unit/web-chat-widget.test.ts` confirms `doc-skyline` / `Skyline Residency Fact Sheet` render in the recessed `SOURCES` strip and `9.0 ms` renders in the card header. | **PASS** |
| `AC-06` | `FR-05`, `NFR-04`, `EC-05` | `apps/web/index.html` loads `Plus Jakarta Sans` and `Fraunces` (`display=swap`); `apps/web/src/styles.css` defines Warm Ivory (`#faf7f2`), Deep Maroon (`#6d162b`), Rose-Crimson (`#be123c`), rose-blush (`#f7ecee`), 800px `.chat-column`, and offline system font stacks; verified via `vite build`. | **PASS** |
| `AC-07` | `FR-06`, `EC-03` | `tests/unit/web-operator-queue.test.ts` confirms `401`/`403` error handling + queue clearing, human-friendly `Viewing Requested` / `High Priority` / `Open` / `Claimed` labels, `Protected` lead contact badge, and `PATCH` updates. | **PASS** |
| `AC-08` | `FR-07`, `EC-01` | `tests/unit/web-chat-widget.test.ts` and `tests/integration/web-client.integration.test.ts` confirm exact `idempotencyKey` reuse on retry and replay over live HTTP. | **PASS** |

---

## 3. Cross-Cutting Engineering & Review Checks

- **Layer Boundaries (`NFR-03`)**: `tests/unit/layer-boundaries.test.ts` passed (4/4); zero modifications to `apps/api`, `apps/ai`, or `packages/shared`.
- **PII & Security Hygiene (`NFR-01`)**: All dynamic DOM strings pass through `escapeHtml()`; qualification/handoff/lead fields pass through `sanitizeForDisplay()` / `redactPii()`; operator Bearer token remains strictly in memory (`type="password"`, `autocomplete="off"`).
- **Observability (`NFR-05`)**: Total `durationMs` shown unobtrusively on every assistant card (`tabular-nums`), and full 6-step timing breakdown + `correlationId` available inside **Demo & Diagnostics**.
- **Residual Risks / Follow-Ups**: Visual browser verification can be done anytime via `npm run dev --workspace=@nuvortiq/web` alongside `apps/api`.
