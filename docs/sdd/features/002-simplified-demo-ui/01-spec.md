# Feature Specification (Stage 1) — 002-simplified-demo-ui: Simplified Stakeholder Demo UI

- **Feature ID**: `002-simplified-demo-ui`
- **Slug**: `simplified-demo-ui`
- **Owner**: `Prashant Sahni`
- **Status**: `Approved`
- **Created**: `2026-12-12`
- **Approved By**: `Prashant Sahni / 2026-12-12`
- **Project Baseline**: [`01-project-spec.md`](../../project/01-project-spec.md)
- **Related Feature**: [`001-grounded-real-estate-routing`](../001-grounded-real-estate-routing/01-spec.md)

---

## 1. Business Problem & Goal

- **Problem Statement**: The existing `apps/web` console (`001-grounded-real-estate-routing`) exposes internal plumbing directly in the primary chat flow—including raw uppercase enum strings (`ANSWER_GROUNDED`, `Priority: NURTURE`), inline session/idempotency identifiers (`sess-...`, `idem-...`), scenario buttons, replay controls, and dense gray-blue boxes. While useful for engineering verification, this visual clutter distracts non-technical clients and stakeholders during live product demos.
- **Goal / Outcome**: Redesign and simplify `apps/web` (`index.html`, `main.ts`, `ChatWidget`, `OperatorQueueView`, and `styles.css`) into a refined, stakeholder-ready demo interface using the approved **Warm Ivory, Deep Maroon & Rose-Crimson** visual system, while preserving 100% of existing functionality, idempotency guarantees, PII redaction, and monorepo layer boundaries.
- **Success Metrics**:
  - `SM-01`: On initial load, 0 raw internal identifiers (`sess-*`, `idem-*`, `corr-*`) or uppercase `RoutingAction` enum codes appear in the default Visitor Chat canvas.
  - `SM-02`: All existing demo diagnostics (scenario presets, channel selector, replay last turn, raw IDs, and per-step `durationMs` breakdown) remain 1-click accessible via the collapsible **Demo & Diagnostics** drawer.
  - `SM-03`: 100% of existing and updated unit/integration/E2E tests pass with zero regressions in PII safety or API contract behavior.

---

## 2. Target Users & Personas

| Persona | Interaction with Feature | Permissions / Scope |
| :--- | :--- | :--- |
| **Client Stakeholder / Executive Viewer** | Watches or tries live Visitor Chat walkthroughs; evaluates grounded answers, citations, and specialist handoffs. | Public Visitor view only; needs clean, jargon-free labels and clear visual hierarchy. |
| **Prospective Real Estate Visitor** | Submits property, amenity, pricing, or viewing enquiries and receives grounded replies or specialist handoff confirmation. | Public Visitor view; can start a New Session and submit/retry turns. |
| **Demo Presenter / Solutions Engineer** | Runs repeatable client walkthroughs using scenario presets, inspects latency breakdowns, and replays turns for idempotency demos. | Uses collapsible **Demo & Diagnostics** drawer and switches between Visitor and Operator views. |
| **Licensed Real Estate / Legal Operator** | Authenticates with Bearer token in **Operator Queue**, reviews PII-protected escalations and qualified leads, and claims/resolves/overrides priority. | Protected Operator view; requires valid operator Bearer token enforced server-side by `apps/api`. |

---

## 3. Functional Requirements (`FR-*`)

| ID | Priority | Requirement | Notes |
| :--- | :--- | :--- | :--- |
| `FR-01` | Must | **Minimal Top Header Bar**: Render a clean, single-row top header containing the brand mark + `Nuvortiq` / `Real Estate Routing` title, a centered `Visitor` / `Operator` segmented view switcher, and contextual right-side controls (`Demo & Diagnostics` toggle and `New Session` reset in Visitor view; operator auth status / refresh controls in Operator view). | Remove feature slug subtitle (`001-grounded-real-estate-routing`) from the main header. |
| `FR-02` | Must | **Collapsible Demo & Diagnostics Drawer**: Move demo scenario chips, channel selector (`WEB_CHAT`, etc.), `Replay Last Turn` button, raw `sessionId` / `idempotencyKey` / `correlationId` readouts, and full per-step latency breakdowns (`validateAndDedupeMs`, `classifyMs`, `retrieveAndGateMs`, `scoreAndRouteMs`, `draftMs`, `persistAndEmitMs`) into a collapsible **Demo & Diagnostics** drawer that defaults to **closed** on initial page load. | All diagnostic and replay capabilities from `001` must remain fully functional when opened. |
| `FR-03` | Must | **Plain-Language Status & Priority Labels**: Map `RoutingAction` and `LeadPriority` values to human-readable UI labels while keeping underlying `@nuvortiq/shared` enum types and values unchanged (`ANSWER_GROUNDED` → `Verified Answer`, `QUALIFY_AND_CAPTURE` → `Lead Qualification`, `ESCALATE_TO_HUMAN` → `Specialist Handoff`, `SAFE_DEFLECTION` → `Guidance Notice`; `HOT` → `High Priority`, `WARM` → `Warm Lead`, `NURTURE` → `Standard`). In Visitor Chat, display a priority pill only when priority is elevated (`HOT` / `WARM`) or on a handoff, omitting routine `NURTURE` pills on standard grounded FAQs. | Underlying `data-*` attributes or state enums remain canonical for tests/API contracts. |
| `FR-04` | Must | **Disciplined Conversation Layout, Citations & PII-Safe Summaries**: Align the Visitor conversation column (session divider, right-aligned visitor bubbles, left-aligned assistant cards, and bottom floating composer) to a single centered vertical rail (max-width ~800px). Group approved source citations in a clean recessed `SOURCES` footer strip inside the assistant card, display total turn latency (`tabular-nums`, e.g., `2.8 ms`) unobtrusively in the card header, and render qualification/handoff signals in a structured recessed footer strip that displays `Contact: Protected` and never exposes raw emails or phone numbers. | Preserves `redactPii` / `sanitizeForDisplay` guarantees from `001`. |
| `FR-05` | Must | **Warm Ivory, Deep Maroon & Rose-Crimson Design System & Typography**: Load `Plus Jakarta Sans` (body/UI) and `Fraunces` (editorial display brand title) in `apps/web/index.html` with clean system fallbacks, and apply the approved palette in `apps/web/src/styles.css`: Warm Ivory canvas (`#FAF7F2`), pure white elevated cards (`#FFFFFF`) with warm stone hairline borders (`#E8E1D9`), soft rose-blush visitor bubbles (`#F7ECEE` with `#2D1219` text), Deep Maroon (`#6D162B`) primary anchors (active view pill, Send button, logo facet), Deep Red-Pink / Rose-Crimson (`#BE123C` / `#FFF1F2`) for `High Priority` / urgent badges, muted sage-emerald for `Verified Answer`, and calm warm-stone for `Specialist Handoff`. | Comfortable `15px–16px` body text, `1.6` line-height, `tabular-nums` for latencies/metrics, `0.06em` uppercase tracking strictly for micro-labels. |
| `FR-06` | Must | **Cohesive Operator Queue Redesign**: Apply the same Warm Ivory + Deep Maroon / Rose-Crimson visual system, clean typography, and human-friendly status/priority pills to `OperatorQueueView`, preserving Bearer token authentication, clean `401`/`403` error notices, escalation cards (`Claim`, `Resolve`, priority override select, optional operator note, `Save Override`), and the PII-safe Qualified Leads table. | Never expose raw contact PII in escalation cards or leads table. |
| `FR-07` | Must | **Functional Parity & Idempotency Preservation**: Preserve all existing state transitions in `chatState.ts` and `operatorState.ts`, including stable `idempotencyKey` generation, exact key reuse on failed-turn retry and `Replay Last Turn`, `New Session` reset behavior, and zero direct imports from `apps/api` or `apps/ai`. | `apps/web` may only import from `@nuvortiq/shared` and its own internal modules. |
| `FR-08` | Should | **Accessible & Responsive Layout**: Support desktop and laptop/tablet viewports cleanly without horizontal overflow, provide keyboard-accessible drawer toggle/close (`Escape` key and close button) with `aria-expanded` / `aria-controls`, and maintain WCAG AA text contrast across all interactive elements and badges. | Drawer overlays cleanly or stacks on narrower viewports without obscuring the composer. |

---

## 4. Non-Functional Requirements (`NFR-*`)

| ID | Category | Measurable Target |
| :--- | :--- | :--- |
| `NFR-01` | Security & PII | Zero raw PII (emails, phone numbers) rendered in qualification chips, handoff summaries, operator queue cards, or client-side logs; Bearer token never persisted to `localStorage` or logged. |
| `NFR-02` | Accessibility & Contrast | All primary text, buttons, bubbles, and status pills meet WCAG 2.1 AA contrast (>= 4.5:1 for normal text, >= 3:1 for large text/UI controls); interactive controls are keyboard navigable. |
| `NFR-03` | Layer Boundaries | Zero edits to `apps/api`, `apps/ai`, or `packages/shared` contracts; `apps/web` continues communicating exclusively via `/api/v1/*` HTTP endpoints. |
| `NFR-04` | Reliability & Fallback | If external Google Fonts CDN is unreachable/offline, UI renders cleanly using local serif/sans system font fallbacks with zero layout breakage or blocking errors. |
| `NFR-05` | Observability Visibility | Per-turn total latency (`totalMs`) remains visible unobtrusively on assistant turns, and full 6-step `durationMs` breakdown + `correlationId` remain inspectable inside the **Demo & Diagnostics** drawer. |

---

## 5. Edge Cases & Failure Scenarios (`EC-*`)

| ID | Scenario | Expected Behavior |
| :--- | :--- | :--- |
| `EC-01` | Network failure or `5xx` API error while sending a visitor message | Show a clean, user-safe error banner inside the conversation column with a 1-click **Retry** button that reuses the exact same `idempotencyKey`. |
| `EC-02` | Visitor submits message containing raw email or phone number | Qualification/handoff footer displays `Contact: Protected` and redacted context; raw email/phone is never rendered in structured signal chips or operator summaries. |
| `EC-03` | Operator loads queue with missing, invalid (`401`), or forbidden (`403`) Bearer token | Render a clear, styled authentication notice without exposing stack traces or stale queue data. |
| `EC-04` | User opens **Demo & Diagnostics** drawer on a narrow laptop/tablet viewport (`<= 1024px`) | Drawer overlays cleanly with a visible close button and `Escape` dismissal without causing horizontal page overflow or trapping focus. |
| `EC-05` | External font stylesheet fails to load (offline demo environment) | Browser falls back cleanly to system sans/serif stacks (`-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` and `Georgia, serif`) with intact alignment and readability. |

---

## 6. Out-of-Scope Boundaries

Explicitly excluded from `002-simplified-demo-ui`:
- Any changes to `apps/api` routes, database schema, authentication logic, or `apps/ai` retrieval/classification/routing prompts.
- Any breaking changes to `@nuvortiq/shared` DTOs, `RoutingAction`, or `LeadPriority` enum string values.
- Dark mode / user-selectable theme switcher.
- Real-time WebSockets, streaming token output, or voice/file attachment uploads.
- New backend analytics dashboards or CRM integrations.

---

## 7. Testable Acceptance Criteria (`AC-*`)

| ID | Mapped `FR-*`/`EC-*` | Verification (`Given / When / Then`) |
| :--- | :--- | :--- |
| `AC-01` | `FR-01`, `FR-02` | **Given** a fresh load of the Visitor view, **When** the page renders, **Then** the top header shows the Nuvortiq brand, `Visitor` / `Operator` switcher, `Demo & Diagnostics` toggle, and `New Session` button, and the Demo & Diagnostics drawer is collapsed by default with no raw `sess-` / `idem-` IDs or scenario chips cluttering the main canvas. |
| `AC-02` | `FR-02`, `FR-07` | **Given** the Visitor view, **When** the user clicks `Demo & Diagnostics`, **Then** the drawer opens displaying the demo scenario presets, channel selector, `Replay Last Turn` control, session/idempotency/correlation IDs, and last-turn step timing breakdown (`durationMs`), and clicking a scenario preset populates/sends the turn cleanly. |
| `AC-03` | `FR-03` | **Given** an assistant response with `action: "ANSWER_GROUNDED"` and `priority: "NURTURE"`, **When** rendered in Visitor Chat, **Then** the badge reads `Verified Answer` (not `ANSWER_GROUNDED`) and no routine `NURTURE` priority pill is displayed. |
| `AC-04` | `FR-03`, `FR-04`, `EC-02` | **Given** an assistant response with `action: "ESCALATE_TO_HUMAN"`, `priority: "HOT"`, and visitor contact info, **When** rendered in Visitor Chat, **Then** the card displays `Specialist Handoff` and `High Priority` pills, renders structured qualification signals with `Contact: Protected`, and contains zero raw email addresses or phone numbers. |
| `AC-05` | `FR-04`, `NFR-05` | **Given** a grounded assistant response with approved citations and `timingsMs`, **When** rendered in Visitor Chat, **Then** citations appear as neat reference tags in the card's `SOURCES` footer strip and total turn latency (`tabular-nums` ms) appears unobtrusively in the card header. |
| `AC-06` | `FR-05`, `NFR-04` | **Given** `apps/web/index.html` and `apps/web/src/styles.css`, **When** built and rendered, **Then** `Plus Jakarta Sans` and `Fraunces` are configured with system fallbacks, and the Warm Ivory (`#FAF7F2`), Deep Maroon (`#6D162B`), Rose-Crimson (`#BE123C`), and rose-blush (`#F7ECEE`) tokens govern the UI cleanly. |
| `AC-07` | `FR-06`, `EC-03` | **Given** the Operator view, **When** an operator authenticates, views escalations/leads, or receives `401`/`403`, **Then** the redesigned Operator Queue renders human-friendly status/priority pills, PII-protected lead data, working `Claim`/`Resolve`/`Save Override` actions, and clear auth error handling. |
| `AC-08` | `FR-07`, `EC-01` | **Given** a failed turn submission in Visitor Chat, **When** the user clicks **Retry** (or clicks **Replay Last Turn** in the diagnostics drawer after a successful turn), **Then** the exact same `idempotencyKey` is sent to `/api/v1/chat/turns` and all unit/integration/web test suites pass. |

---

## 8. Open Questions & Assumptions

- [x] `Q-01`: Confirmed — show `Demo & Diagnostics` + `New Session` in Visitor view, and operator auth status + `Refresh Queue` in Operator view.
- [x] `Q-02`: Confirmed — load `Plus Jakarta Sans` and `Fraunces` via Google Fonts `<link>` in `apps/web/index.html` with clean offline system fallbacks.
- **Assumptions**:
  - All existing `data-testid` hooks used by automated tests will either be preserved or updated cleanly alongside their corresponding tests in `tests/`.
  - No backend or shared-package API contract changes are required.
