# Non-Technical Design (Stage 2) — 002-simplified-demo-ui: Simplified Stakeholder Demo UI

- **Feature ID**: `002-simplified-demo-ui`
- **Status**: `Approved`
- **Last Updated**: `2026-12-12`
- **Approved By**: `Prashant Sahni / 2026-12-12`
- **Spec Reference**: [`01-spec.md`](./01-spec.md)

---

## 1. End-to-End User Journeys

### Journey A: Stakeholder Live Demo Walkthrough (Visitor View)
1. **Landing**: A client stakeholder or demo presenter opens the Nuvortiq web app. They see a serene, uncluttered Warm Ivory canvas (`#FAF7F2`) with a minimal white header showing only the serif **Nuvortiq** brand mark, the **Visitor / Operator** segmented toggle, **Demo & Diagnostics** (collapsed), and **New Session**.
2. **Routine Grounded FAQ**: The visitor asks *"What amenities and unit types does Skyline Residency offer?"*.
   - Their message appears in a soft rose-blush bubble aligned cleanly to the right rail.
   - The assistant responds in a pure white card aligned to the left rail with a calm sage-emerald **Verified Answer** pill and an unobtrusive `2.8 ms` timing readout (no noisy `NURTURE` badge or raw `ANSWER_GROUNDED` enum).
   - Approved sources appear as neat reference tags in a recessed `SOURCES` footer strip (`SRC-101 · Skyline Residency Brochure`).
3. **High-Intent Buyer / Specialist Handoff**: The visitor asks to buy a 3BHK in Whitefield within 2 months (budget 1.8 Cr) and shares contact details or requests a viewing.
   - The assistant responds with a calm warm-stone **Specialist Handoff** pill paired with a deep red-pink **High Priority** pill.
   - A recessed footer strip shows structured lead signals (`Intent: Buyer`, `Area: Whitefield · 3BHK`, `Budget: 1.8 Cr`, `Timeline: < 2 Months`, `Contact: Protected`) without ever displaying raw email addresses or phone numbers.
4. **Reset**: Clicking **New Session** clears the conversation cleanly and generates a fresh session ID.

### Journey B: Technical Walkthrough with Demo & Diagnostics Drawer
1. **Open Drawer**: During a technical Q&A, the presenter clicks **Demo & Diagnostics** in the header.
2. **Use Controls**: A clean white right-hand slide-over drawer opens, revealing one-click **Demo Scenarios**, the **Channel** selector (`WEB_CHAT`, etc.), **Replay Last Turn** (to demonstrate idempotency), raw `Session ID` / `Idempotency Key` / `Correlation ID`, and the 6-step `durationMs` breakdown for the last turn.
3. **Close Drawer**: Clicking `×` or pressing `Escape` closes the drawer, returning immediately to the distraction-free stakeholder view.

### Journey C: Operator Queue Review & Escalation Handling
1. **Switch View**: The presenter or operator clicks **Operator** in the top segmented switcher. The header transitions cleanly to operator context (auth status indicator + **Refresh Queue**).
2. **Authenticate**: The operator enters their Bearer token and loads the queue. If the token is missing or unauthorized (`401` / `403`), a clear, styled notice explains the required role (`AGENT` or `ADMIN`) without exposing stale data.
3. **Act on Escalations**: The operator reviews PII-protected escalation cards with human-friendly priority (`High Priority`, `Warm Lead`, `Standard`) and status (`Open`, `Claimed`, `Resolved`) pills, then clicks **Claim**, **Resolve**, or saves a **Priority Override** with an optional note.

---

## 2. Business & Stakeholder Workflows

- **Pre-Demo Preparation**: Presenter opens the app; by default, internal IDs and debug controls are hidden so screen-sharing starts clean.
- **Live Client Pitch**: Presenter types naturally or briefly opens **Demo & Diagnostics** to trigger a preset scenario, then closes it so stakeholders focus on grounded answers, citations, and safe handoffs.
- **Human-in-the-Loop Escalation Handoff**: When the routing engine triggers `ESCALATE_TO_HUMAN`, the Visitor sees a clear **Specialist Handoff** confirmation while the escalation immediately appears in the protected **Operator Queue** for a licensed advisor or legal specialist.

---

## 3. Role Interactions & Permissions Matrix

| Role | Visitor Chat | Demo & Diagnostics Drawer | New Session | Operator Queue View | Claim / Resolve / Override |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Visitor / Stakeholder** | View & Send | Optional (UI toggle) | Allowed | Blocked (`401`) | Blocked (`401`) |
| **Demo Presenter** | View & Send | Full access (local UI) | Allowed | Requires `AGENT`/`ADMIN` token | Requires `AGENT`/`ADMIN` token |
| **Operator (`AGENT` / `ADMIN`)** | View & Send | Full access | Allowed | Allowed (server-verified) | Allowed (server-verified) |

---

## 4. Human-in-the-Loop (HITL) Boundaries

- **Unchanged Backend Governance**: All grounding gates, PII redaction, legal/probate escalation rules, and server-side RBAC checks remain enforced by `apps/api` and `apps/ai`.
- **UI Clarity for HITL**: Whenever automation stops (`ESCALATE_TO_HUMAN`), the UI clearly labels the turn **Specialist Handoff** (never implying the AI gave legal or binding advice) and displays `Contact: Protected` so visitors know their details are safeguarded while queued for a human specialist.

---

## 5. Plain-Language Display & Badge Rules (Mapped to `FR-03`)

| Canonical Value | Plain-Language UI Label | Visitor Chat Visibility Rule | Visual Tone |
| :--- | :--- | :--- | :--- |
| `ANSWER_GROUNDED` | `Verified Answer` | Always shown on grounded replies | Muted sage-emerald |
| `QUALIFY_AND_CAPTURE` | `Lead Qualification` | Always shown on qualification turns | Calm warm stone |
| `ESCALATE_TO_HUMAN` | `Specialist Handoff` | Always shown on human handoffs | Warm stone + maroon icon |
| `SAFE_DEFLECTION` | `Guidance Notice` | Always shown on safe deflections | Soft warm amber |
| `HOT` (Priority) | `High Priority` | Shown in Visitor Chat & Operator Queue | Soft rose-blush + deep red-pink (`#BE123C`) |
| `WARM` (Priority) | `Warm Lead` | Shown in Visitor Chat & Operator Queue | Soft champagne-amber |
| `NURTURE` (Priority) | `Standard` | **Hidden** on routine Visitor FAQs; shown in Operator Queue & Diagnostics | Muted warm neutral |
| `OPEN` / `CLAIMED` / `RESOLVED` | `Open` / `Claimed` / `Resolved` | Operator Queue only | Soft slate / warm maroon-tint / sage-emerald |
