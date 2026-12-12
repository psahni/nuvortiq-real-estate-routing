# High-Level Technical Design (Stage 3 — HLD) — 002-simplified-demo-ui: Simplified Stakeholder Demo UI

- **Feature ID**: `002-simplified-demo-ui`
- **Status**: `Approved`
- **Last Updated**: `2026-12-12`
- **Approved By**: `Prashant Sahni / 2026-12-12`
- **Spec Reference**: [`01-spec.md`](./01-spec.md)
- **Non-Technical Design**: [`02-non-technical-design.md`](./02-non-technical-design.md)

---

## 1. System Context & Scope

`002-simplified-demo-ui` is a **frontend-only presentation and UX architecture upgrade** strictly scoped to `apps/web` (plus updated frontend unit tests in `tests/unit/`). It preserves all existing HTTP contracts with `apps/api` (`/api/v1/chat/turns`, `/api/v1/operator/escalations`, `/api/v1/operator/leads`, `PATCH /api/v1/operator/escalations/:escalationId`) and all shared contracts in `packages/shared`.

---

## 2. Architecture Diagram

```mermaid
flowchart LR
  User["Stakeholder / Visitor / Operator Browser"]

  subgraph Web["apps/web (Redesigned Presentation Layer)"]
    Shell["main.ts — App Shell & Contextual Top Header"]
    ChatUI["ChatWidget.ts — Aligned 800px Chat + Diagnostics Drawer"]
    OpUI["OperatorQueueView.ts — Warm Ivory Operator Queue"]
    State["chatState.ts & operatorState.ts — Pure State & Label Mappers"]
    CSS["styles.css + index.html — Warm Ivory / Maroon / Rose-Crimson Tokens + Fonts"]
    ApiClient["apiClient.ts — Typed Fetch Client (/api/v1/*)"]
  end

  subgraph Shared["packages/shared (Unchanged)"]
    Contracts["DTOs, RoutingAction, LeadPriority, redactPii()"]
  end

  subgraph Backend["apps/api & apps/ai (Unchanged)"]
    API["apps/api — REST, RBAC, Store, Audit"]
    AI["apps/ai — Grounding, Scoring, Drafting"]
  end

  User --> Shell
  Shell --> ChatUI
  Shell --> OpUI
  ChatUI --> State
  OpUI --> State
  ChatUI --> ApiClient
  OpUI --> ApiClient
  Web --> Contracts
  ApiClient -- "HTTPS/JSON /api/v1/*" --> API
  API --> AI
```

---

## 3. Monorepo Layer & Component Boundaries

- **`apps/web` (Modified)**:
  - Owns layout shell (`main.ts`), HTML rendering (`ChatWidget.ts`, `OperatorQueueView.ts`), UI presentation metadata (`chatState.ts`, `operatorState.ts`), typography loading (`index.html`), and design tokens (`styles.css`).
  - Imports **only** from `@nuvortiq/shared` and internal `apps/web/src/*` modules. Zero imports from `apps/api` or `apps/ai`.
- **`packages/shared` (Unchanged)**:
  - Remains the single source of truth for `RoutingAction`, `LeadPriority`, `EscalationStatus`, `TurnRequest`/`TurnResponse`, `HandoffBrief`, `LeadSummary`, and `redactPii`.
- **`apps/api` & `apps/ai` (Unchanged)**:
  - No route, schema, prompt, or auth changes.

---

## 4. End-to-End Data Flow

1. **Shell Coordination (`main.ts`)**:
   - Renders the minimal top header with `Visitor` / `Operator` view switcher and contextual right-hand actions (`Demo & Diagnostics` + `New Session` when in Visitor view; operator auth status badge + `Refresh Queue` when in Operator view).
   - Bridges header actions cleanly to mounted `ChatWidget` (`toggleDiagnostics()`, `resetSession()`) and `OperatorQueueView` (`refresh()`, auth status callback) via clean component handles rather than duplicating headers inside each pane.
2. **Visitor Turn Flow (`ChatWidget.ts` -> `chatState.ts` -> `apiClient.ts`)**:
   - User submits text from the 800px-aligned floating composer (or selects a preset from the **Demo & Diagnostics** drawer).
   - `sendChatMessage()` generates a stable `idempotencyKey`, calls `POST /api/v1/chat/turns`, updates `ChatWidgetState`, and re-renders the conversation rail and drawer diagnostics.
   - Failed attempts display an inline retry banner reusing the exact `idempotencyKey`.
3. **Operator Queue Flow (`OperatorQueueView.ts` -> `operatorState.ts` -> `apiClient.ts`)**:
   - Operator submits Bearer token (kept in memory only, never persisted) to fetch escalations and leads.
   - `Claim`, `Resolve`, and `Save Override` invoke `PATCH /api/v1/operator/escalations/:escalationId` and update the queue state and header auth indicator.

---

## 5. External Dependencies & Assets

- **Google Fonts (`Plus Jakarta Sans` & `Fraunces`)**: Loaded via non-blocking `<link rel="preconnect">` + `<link rel="stylesheet">` in `apps/web/index.html` with `display=swap`.
- **Offline / Restricted Network Resilience**: CSS custom properties define complete system font stacks (`--font-sans`, `--font-display`, `--font-mono`) so offline demos degrade gracefully with zero layout shift or broken rendering (`EC-05`, `NFR-04`).

---

## 6. Security, Privacy & PII Rules

- **Strict HTML Escaping**: Every dynamic string continues passing through `escapeHtml()` before DOM insertion.
- **PII Redaction**: All qualification chips, handoff summaries, redacted contexts, and lead table cells continue passing through `sanitizeForDisplay()` / `redactPii()`. Contact presence is rendered strictly as `Contact: Protected` (never raw email/phone).
- **Token Hygiene**: Operator Bearer tokens remain in ephemeral component memory only (`input[type="password"]`, `autocomplete="off"`), never written to `localStorage`, `sessionStorage`, or console logs.

---

## 7. Observability & Step-Timing Hooks

- **Calm Primary View**: Each assistant turn displays total latency (`timingsMs.totalMs.toFixed(1) ms`) in quiet `tabular-nums` typography in the card header.
- **Full Diagnostics Drawer**: Opening **Demo & Diagnostics** exposes the full 6-step `durationMs` breakdown (`validateAndDedupeMs`, `classifyMs`, `retrieveAndGateMs`, `scoreAndRouteMs`, `draftMs`, `persistAndEmitMs`) with proportional visual bars, plus `sessionId`, latest `idempotencyKey`, and `correlationId`.
- **Backend Audit Logs**: Unchanged; all routing and HITL decisions continue to be audited server-side in `apps/api`.
