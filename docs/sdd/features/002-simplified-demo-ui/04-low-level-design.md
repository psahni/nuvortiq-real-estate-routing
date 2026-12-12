# Low-Level Technical Design (Stage 4 — LLD) — 002-simplified-demo-ui: Simplified Stakeholder Demo UI

- **Feature ID**: `002-simplified-demo-ui`
- **Status**: `Approved`
- **Last Updated**: `2026-12-12`
- **Approved By**: `Prashant Sahni / 2026-12-12`
- **Spec Reference**: [`01-spec.md`](./01-spec.md)
- **HLD Reference**: [`03-high-level-design.md`](./03-high-level-design.md)

---

## 1. Data Schemas & UI State Models

No database or `@nuvortiq/shared` schema changes. All additions are strictly presentation-level fields in `apps/web/src/`.

### 1.1 `ChatWidgetState` Extension (`apps/web/src/chatState.ts`)
Add one optional boolean UI state flag (defaulting to `false` in `createChatState()`):

```ts
export interface ChatWidgetState {
  sessionId: string;
  channel: TurnChannel;
  messages: ChatTurnEntry[];
  latestPriority: LeadPriority | null;
  latestAction: RoutingAction | null;
  latestSignals: QualificationSignals | null;
  handoffRequired: boolean;
  isSending: boolean;
  failedAttempt: SendAttempt | null;
  lastSuccessfulAttempt: SendAttempt | null;
  errorMessage: string | null;
  lastCorrelationId: string | null;
  /** Controls visibility of the collapsible Demo & Diagnostics drawer (defaults to false). */
  diagnosticsOpen: boolean;
}
```

### 1.2 Human-Friendly Presentation Mappers (`apps/web/src/chatState.ts` & `apps/web/src/OperatorQueueView.ts`)

```ts
export const ROUTING_ACTION_META: Record<
  RoutingAction,
  { label: string; tone: "grounded" | "qualify" | "escalate" | "deflect"; description: string }
> = {
  ANSWER_GROUNDED: {
    label: "Verified Answer",
    tone: "grounded",
    description: "Answered from approved, non-expired knowledge sources",
  },
  QUALIFY_AND_CAPTURE: {
    label: "Lead Qualification",
    tone: "qualify",
    description: "Gathering preferences to qualify and capture enquiry",
  },
  ESCALATE_TO_HUMAN: {
    label: "Specialist Handoff",
    tone: "escalate",
    description: "Escalated to a licensed specialist with structured handoff brief",
  },
  SAFE_DEFLECTION: {
    label: "Guidance Notice",
    tone: "deflect",
    description: "Safely deflected because verified, current policy data was unavailable",
  },
};

export const LEAD_PRIORITY_META: Record<
  LeadPriority,
  { label: string; tone: "hot" | "warm" | "nurture" }
> = {
  HOT: { label: "High Priority", tone: "hot" },
  WARM: { label: "Warm Lead", tone: "warm" },
  NURTURE: { label: "Standard", tone: "nurture" },
};
```

- **Priority Badge Visibility Rule (Visitor Chat)**:
  - Render priority badge on an assistant turn **only** when `priority === "HOT" || priority === "WARM" || entry.handoffRequired === true`.
  - Omit `NURTURE` (`Standard`) badges on routine grounded FAQs (`AC-03`).
  - Preserve canonical enum values on `data-action` / `data-priority` HTML attributes for deterministic testing and accessibility tooling.
- **Escalation Status Labels (Operator Queue)**:
  - `OPEN` → `Open`, `CLAIMED` → `Claimed`, `RESOLVED` → `Resolved` (retaining `data-status="OPEN|CLAIMED|RESOLVED"`).

---

## 2. API Request / Response Contracts

Unchanged from `001-grounded-real-estate-routing`:
- `POST /api/v1/chat/turns`
- `GET /api/v1/operator/escalations`
- `GET /api/v1/operator/leads`
- `PATCH /api/v1/operator/escalations/:escalationId`

---

## 3. UI State Machines & Lifecycle Transitions

### 3.1 Demo & Diagnostics Drawer State Machine
- **Initial State**: `diagnosticsOpen = false` (`AC-01`).
- **Transitions**:
  - Header button `Demo & Diagnostics` click -> toggles `diagnosticsOpen` (`false <-> true`), updates `aria-expanded`.
  - Drawer close (`×`) button click or `Escape` key -> sets `diagnosticsOpen = false`.
  - Clicking a scenario preset inside the drawer -> populates the composer textarea (and optionally focuses it) so the presenter can review or press Enter/Send cleanly.
  - Clicking `New Session` -> resets `ChatWidgetState` via `createChatState({ channel: state.channel })` while keeping `diagnosticsOpen` cleanly preserved or closed.

### 3.2 Workspace View Switcher (`apps/web/src/main.ts`)
- **States**: `activeTab: "chat" | "operator"`.
- **Contextual Header Controls**:
  - When `activeTab === "chat"`: show `Demo & Diagnostics` toggle button + `New Session` button; hide operator header controls.
  - When `activeTab === "operator"`: show operator auth status pill (`Operator Authenticated` when loaded without auth error, or `Sign In Required` otherwise) + `Refresh Queue` button; hide visitor diagnostics/session buttons.

---

## 4. Module Interfaces & Component Contracts

### 4.1 `MountedChatWidget` (`apps/web/src/ChatWidget.ts`)
Extend the returned mount handle (backward-compatible) so `main.ts` top bar buttons can drive `ChatWidget`:

```ts
export interface MountedChatWidget {
  getState(): ChatWidgetState;
  toggleDiagnostics(force?: boolean): void;
  resetSession(): void;
  destroy(): void;
}
```
Optional callback option `onStateChange?: (state: ChatWidgetState) => void` on `mountChatWidget(container, client, initialState?, options?)` keeps the header's `Demo & Diagnostics` active state and `aria-expanded` attribute in sync.

### 4.2 `MountedOperatorQueueView` (`apps/web/src/OperatorQueueView.ts`)
Keep existing `getState()`, `refresh()`, `destroy()`, and add optional `onStateChange?: (state: OperatorQueueState) => void` on `mountOperatorQueueView(...)` so `main.ts` can update the header's `Operator Authenticated` pill and disable `Refresh Queue` while loading.

### 4.3 Pure HTML Renderers (Preserved for Unit Testing)
- `renderChatWidgetHtml(state: ChatWidgetState): string`
  - Renders the 800px centered conversation rail (`.chat-column`), session divider (`LIVE SESSION · PROTECTED`), visitor bubbles (`.chat-bubble-visitor`), assistant cards (`.chat-bubble-assistant`) with recessed `.card-footer-strip` for `SOURCES` and qualification/handoff signals, inline error/retry banner, floating composer (`.chat-composer`), and the `.diagnostics-drawer` (`hidden` / `data-open="false"` when `state.diagnosticsOpen === false`).
- `renderOperatorQueueHtml(state: OperatorQueueState): string`
  - Renders the centered operator layout (max-width `1060px`), clean auth/filter bar, styled `401`/`403` banners, escalation cards with human-readable titles/pills/signals/actions, and the PII-safe Qualified Leads table.

---

## 5. Design Tokens & Typography (`apps/web/index.html` & `apps/web/src/styles.css`)

### 5.1 Fonts (`apps/web/index.html`)
```html
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link
  href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;1,9..40,400&family=Inter:wght@400;500;600&display=swap"
  rel="stylesheet"
/>
```

### 5.2 Core CSS Custom Properties (`apps/web/src/styles.css`)
```css
:root {
  --font-sans: "DM Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-display: "DM Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  /* Warm Ivory + Deep Maroon + Rose-Crimson Palette */
  --bg: #faf7f2;
  --surface: #ffffff;
  --surface-subtle: #faf7f4;
  --surface-track: #f4efea;
  --border: #e8e1d9;
  --border-subtle: #f1ece6;

  --text: #1c1917;
  --text-secondary: #57534e;
  --muted: #78716c;

  /* Primary Brand Anchor: Deep Maroon */
  --primary: #6d162b;
  --primary-hover: #881b36;
  --primary-contrast: #ffffff;

  /* Expressive Accent: Deep Red-Pink / Rose-Crimson */
  --rose: #be123c;
  --rose-bg: #fff1f2;
  --rose-border: #fecdd3;

  /* Visitor Bubble: Soft Rose-Blush Ivory */
  --visitor-bg: #f7ecee;
  --visitor-border: #e9d3d8;
  --visitor-text: #2d1219;

  /* Semantic Status Pills */
  --grounded-bg: #ecfdf5;
  --grounded-fg: #047857;
  --grounded-border: #a7f3d0;

  --handoff-bg: #f5f2ee;
  --handoff-fg: #44403c;
  --handoff-border: #e7e2da;

  --warm-bg: #fef3c7;
  --warm-fg: #92400e;
  --warm-border: #fde68a;

  --radius-card: 16px;
  --radius-pill: 999px;
  --shadow-card: 0 1px 2px rgba(28, 25, 23, 0.04), 0 4px 16px rgba(28, 25, 23, 0.03);
  --shadow-composer: 0 2px 8px rgba(28, 25, 23, 0.05), 0 10px 28px rgba(28, 25, 23, 0.06);
  --shadow-drawer: -8px 0 32px rgba(28, 25, 23, 0.08);
}
```

### 5.3 Alignment Grid Invariants
- `.chat-column`: `max-width: 800px; width: 100%; margin: 0 auto;` — houses the session divider, `.chat-timeline`, inline error banner, and `.chat-composer` so every left and right rail aligns to the exact same 800px bounds.
- `.chat-bubble-assistant`: `align-self: flex-start; max-width: 84%; width: fit-content; min-width: 320px;`
- `.chat-bubble-visitor`: `align-self: flex-end; max-width: 78%;`
- `.diagnostics-drawer`: fixed/sticky right slide-over panel (`width: 360px; max-width: 92vw;`) that opens cleanly without shifting or breaking the 800px chat column on smaller screens.

---

## 6. Error, Timeout & Fallback Modes

- **API/Network Failure (`EC-01`)**: Rendered inside `.chat-column` directly above `.chat-composer` with a styled rose-tinted alert and `Retry Same Attempt` button (`data-action="retry-send"`), reusing `state.failedAttempt.idempotencyKey`.
- **Operator Auth Errors (`EC-03`)**: `401` and `403` errors render styled alert banners with `data-testid="operator-auth-error"` and clear `Unauthorized (401)` / `Forbidden (403)` messaging while clearing stale queue rows.
- **Offline Fonts (`EC-05`)**: System serif/sans stacks render immediately without blocking interactivity.

---

## 7. Per-Step Latency (`durationMs`) & Audit/Decision Logging

- **Primary Chat Card**: Displays `<span class="turn-latency" data-testid="turn-latency">${timings.totalMs.toFixed(1)} ms</span>` with `font-variant-numeric: tabular-nums`.
- **Diagnostics Drawer**: Renders the latest assistant turn's full 6-step timing breakdown (`Validate & Dedupe`, `Classify Intent`, `Retrieve & Gate`, `Score & Route`, `Draft Reply`, `Persist & Emit`) with proportional progress bars and `tabular-nums` ms values, plus `sessionId`, `idempotencyKey`, and `correlationId`.
- **Backend Audit Integrity**: All server-side structured audit logs remain untouched in `apps/api`.
