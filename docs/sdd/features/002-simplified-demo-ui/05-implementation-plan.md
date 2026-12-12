# Implementation Plan (Stage 5) — 002-simplified-demo-ui: Simplified Stakeholder Demo UI

- **Feature ID**: `002-simplified-demo-ui`
- **Status**: `Approved`
- **Last Updated**: `2026-12-12`
- **Approved By**: `Prashant Sahni / 2026-12-12`
- **Spec / Design Refs**: [`01-spec.md`](./01-spec.md), [`02-non-technical-design.md`](./02-non-technical-design.md), [`03-high-level-design.md`](./03-high-level-design.md), [`04-low-level-design.md`](./04-low-level-design.md)

---

## 1. Execution Strategy & Layer Ordering

This feature is strictly scoped to the frontend presentation layer (`apps/web`) and its unit tests (`tests/unit/`). No changes are made to `packages/shared`, `apps/api`, or `apps/ai`.

Execution order:
1. **`apps/web` HTML & Design Tokens (`T-01`, `T-02`)**: Load `Plus Jakarta Sans` + `Fraunces` in `apps/web/index.html` and establish the Warm Ivory / Deep Maroon / Rose-Crimson tokens and 800px grid layout in `apps/web/src/styles.css`.
2. **`apps/web` Pure State & Label Mappers (`T-03`)**: Add `diagnosticsOpen` (default `false`) and human-friendly `ROUTING_ACTION_META` / `LEAD_PRIORITY_META` in `apps/web/src/chatState.ts` and `apps/web/src/index.ts` exports.
3. **`apps/web` Components & Shell (`T-04`, `T-05`, `T-06`)**: Update `ChatWidget.ts`, `OperatorQueueView.ts`, and `main.ts` to implement the minimal contextual top bar, aligned 800px conversation rail, recessed card footers, collapsible **Demo & Diagnostics** drawer, and cohesive Operator Queue.
4. **Tests & Verification (`T-07`)**: Update `tests/unit/web-chat-widget.test.ts` and `tests/unit/web-operator-queue.test.ts` for the new human-friendly labels, default-collapsed drawer, and diagnostics/PII checks; run full test suite, typecheck, and `apps/web` production build; record results in `06-verification-log.md`.

---

## 2. Ordered Atomic Task Breakdown

| Task ID | Layer | Description | Mapped Requirements | Dependencies | Verification Command / Check |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `T-01` | `web` | Update `apps/web/index.html` to load `Plus Jakarta Sans` and `Fraunces` via Google Fonts (`display=swap`) with clean title `Nuvortiq — Real Estate Routing`. | `FR-05`, `NFR-04`, `EC-05`, `AC-06` | None | Inspect `<head>` links and run `npm run build --workspace=@nuvortiq/web`. |
| `T-02` | `web` | Redesign `apps/web/src/styles.css` with Warm Ivory (`#FAF7F2`), pure white cards (`#FFFFFF`), warm stone hairline borders (`#E8E1D9`), soft rose-blush visitor bubbles (`#F7ECEE`), Deep Maroon (`#6D162B`) primary anchors, Rose-Crimson (`#BE123C` / `#FFF1F2`) high-priority pills, strict 800px `.chat-column` alignment rails, recessed card footer strips, responsive `.diagnostics-drawer`, and Operator Queue styles. | `FR-04`, `FR-05`, `FR-06`, `FR-08`, `NFR-02`, `EC-04`, `AC-05`, `AC-06` | `T-01` | `npm run build --workspace=@nuvortiq/web` (Vite CSS bundle succeeds with zero errors). |
| `T-03` | `web` | Update `apps/web/src/chatState.ts` (and `apps/web/src/index.ts` exports) to map `ROUTING_ACTION_META` to human-friendly labels (`Verified Answer`, `Lead Qualification`, `Specialist Handoff`, `Guidance Notice`), add `LEAD_PRIORITY_META` (`High Priority`, `Warm Lead`, `Standard`), and add `diagnosticsOpen: boolean` (default `false`) to `ChatWidgetState`. | `FR-02`, `FR-03`, `FR-07`, `AC-01`, `AC-03`, `AC-04` | None | `npm run typecheck` passes cleanly. |
| `T-04` | `web` | Redesign `apps/web/src/ChatWidget.ts` with aligned 800px `.chat-column`, `LIVE SESSION · PROTECTED` divider, soft rose-blush visitor bubbles, clean assistant cards with selective priority badges (omitting routine `NURTURE` on FAQs), quiet `tabular-nums` turn latency, recessed `SOURCES` and PII-protected qualification/handoff footer strips, inline error/retry banner, floating composer, collapsible `.diagnostics-drawer` (with scenarios, channel, replay, raw IDs, 6-step `durationMs` bars, `Escape` dismissal), and `toggleDiagnostics` / `resetSession` mount handles. | `FR-01`, `FR-02`, `FR-03`, `FR-04`, `FR-07`, `FR-08`, `NFR-01`, `NFR-05`, `EC-01`, `EC-02`, `EC-04`, `AC-01`, `AC-02`, `AC-03`, `AC-04`, `AC-05`, `AC-08` | `T-02`, `T-03` | `npx vitest run tests/unit/web-chat-widget.test.ts` |
| `T-05` | `web` | Redesign `apps/web/src/OperatorQueueView.ts` with cohesive Warm Ivory + Deep Maroon / Rose-Crimson styling, human-friendly status (`Open`, `Claimed`, `Resolved`) and priority (`High Priority`, `Warm Lead`, `Standard`) pills, clean escalation cards (`Claim`, `Resolve`, priority override, operator note), PII-safe Qualified Leads table (`Protected`), and optional `onStateChange` hook for header auth status sync. | `FR-06`, `FR-07`, `FR-08`, `NFR-01`, `EC-03`, `AC-07` | `T-02`, `T-03` | `npx vitest run tests/unit/web-operator-queue.test.ts` |
| `T-06` | `web` | Update `apps/web/src/main.ts` to render the minimal top header (architectural SVG mark in Deep Maroon + Rose-Crimson, serif `Nuvortiq` + `Real Estate Routing`, centered `Visitor` / `Operator` segmented pill toggle, contextual right-side controls: `Demo & Diagnostics` + `New Session` in Visitor view; auth status pill + `Refresh Queue` in Operator view) wired to mounted widget handles. | `FR-01`, `FR-02`, `FR-06`, `FR-08`, `AC-01`, `AC-02`, `AC-07` | `T-04`, `T-05` | `npm run build --workspace=@nuvortiq/web` + `npm run typecheck` |
| `T-07` | `tests` | Update `tests/unit/web-chat-widget.test.ts` and `tests/unit/web-operator-queue.test.ts` to assert human-friendly badges, omitted `NURTURE` pill on routine FAQs, default-collapsed diagnostics drawer vs expanded diagnostics content, PII redaction, retry/replay idempotency, and `401`/`403` operator auth handling. Run full monorepo test suite, layer boundary test, typecheck, and build; complete `06-verification-log.md`. | All `AC-01`–`AC-08`, `NFR-01`–`NFR-05`, `EC-01`–`EC-05` | `T-06` | `npm test && npm run typecheck && npm run build` |

---

## 3. File-by-File Change List

| Action | File Path | Layer | Purpose |
| :--- | :--- | :--- | :--- |
| **Modify** | `apps/web/index.html` | `web` | Load `Plus Jakarta Sans` & `Fraunces` fonts (with `display=swap`) and clean page title. |
| **Modify** | `apps/web/src/styles.css` | `web` | Implement Warm Ivory / Deep Maroon / Rose-Crimson tokens, 800px alignment grid, recessed card footers, collapsible drawer, and Operator Queue styles. |
| **Modify** | `apps/web/src/chatState.ts` | `web` | Update `ROUTING_ACTION_META` to human-friendly labels, add `LEAD_PRIORITY_META`, and add `diagnosticsOpen` (default `false`) to `ChatWidgetState`. |
| **Modify** | `apps/web/src/index.ts` | `web` | Export `LEAD_PRIORITY_META` alongside existing `ChatWidget` / `OperatorQueueView` exports. |
| **Modify** | `apps/web/src/ChatWidget.ts` | `web` | Implement simplified Visitor chat layout, selective priority pills, recessed `SOURCES` / `Contact: Protected` strips, collapsible Demo & Diagnostics drawer, and header handle methods. |
| **Modify** | `apps/web/src/OperatorQueueView.ts` | `web` | Apply cohesive styling, human-friendly status/priority pills, clean escalation cards, PII-safe leads table, and `onStateChange` hook. |
| **Modify** | `apps/web/src/main.ts` | `web` | Implement minimal top header with SVG brand mark, `Visitor` / `Operator` switcher, and contextual header actions wired to both views. |
| **Modify** | `tests/unit/web-chat-widget.test.ts` | `tests` | Verify human-friendly labels, omitted `NURTURE` badge on FAQs, collapsed-by-default diagnostics drawer, PII redaction, and idempotency retry. |
| **Modify** | `tests/unit/web-operator-queue.test.ts` | `tests` | Verify redesigned Operator Queue labels, `401`/`403` error banners, PII-protected leads, and escalation PATCH actions. |
| **Modify** | `docs/sdd/features/002-simplified-demo-ui/06-verification-log.md` | `docs` | Record observed test, typecheck, build, and review results. |

---

## 4. Verification & Test Plan

| AC / EC ID | Test Suite / Check | Verification Command |
| :--- | :--- | :--- |
| `AC-01`, `AC-02` | `tests/unit/web-chat-widget.test.ts` (drawer collapsed by default; expanded drawer shows scenarios, IDs, replay, timings) | `npx vitest run tests/unit/web-chat-widget.test.ts` |
| `AC-03`, `AC-04`, `AC-05`, `EC-02` | `tests/unit/web-chat-widget.test.ts` (plain-language badges, no `NURTURE` pill on routine FAQ, citations footer, `totalMs`, `Contact: Protected`, zero raw PII) | `npx vitest run tests/unit/web-chat-widget.test.ts` |
| `AC-06`, `NFR-04`, `EC-05` | `apps/web` Vite production build + CSS/HTML inspection | `npm run build --workspace=@nuvortiq/web` |
| `AC-07`, `EC-03` | `tests/unit/web-operator-queue.test.ts` (`401`/`403` handling, human-friendly status/priority pills, `Claim`/`Resolve`/`PATCH`, PII-safe leads) | `npx vitest run tests/unit/web-operator-queue.test.ts` |
| `AC-08`, `EC-01` | `tests/unit/web-chat-widget.test.ts` + `tests/integration/web-client.integration.test.ts` | `npm test` |
| `NFR-03` | `tests/unit/layer-boundaries.test.ts` (enforces `apps/web` never imports `apps/api` or `apps/ai`) | `npx vitest run tests/unit/layer-boundaries.test.ts` |

---

## 5. Safety, Migration & Rollback Checks

- **Zero Schema / API Migration Risk**: No database, backend, AI, or shared-contract changes are performed.
- **Instant Rollback**: Because all changes are confined to `apps/web/` and `tests/unit/web-*.test.ts`, reverting the feature commit cleanly restores the prior UI with zero data impact.
- **Blast-Radius Mitigation**: All existing state functions (`sendChatMessage`, `retryFailedAttempt`, `replayLastSuccessfulAttempt`, `loadOperatorQueue`, `updateOperatorEscalation`) keep their exact signatures and behavioral contracts.
