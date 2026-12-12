# Non-Technical Design (Stage 2) — 001-grounded-real-estate-routing: Grounded Real Estate Q&A, Qualification & Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **Spec Reference**: [`01-spec.md`](./01-spec.md)
- **Audience**: Founder, Business / Sales Team, Operations / Agents
- **Status**: `Approved`
- **Created**: `2026-12-09`
- **Approved By**: `Prashant Sahni (2026-12-09)`

---

## 1. Plain-Language Goal

Help property visitors get accurate answers from approved information only, share key details naturally without filling out long forms, and connect high-intent or tricky enquiries to the right human team member with full context.

---

## 2. Everyday User Journeys

### Journey A: Buyer or Investor Asking Property / Process Questions (`FR-01`, `FR-02`, `FR-04`)
1. A buyer or NRI/out-of-state investor opens the chat or enquiry flow and asks about a project, area, payment/buying steps, or viewing options.
2. The assistant checks approved property/process material first.
3. If approved facts exist, it gives a clear, helpful answer with a source reference (`ANSWER_GROUNDED`) and suggests a practical next step (such as sharing budget/timeline or requesting a viewing).
4. If the answer is not in approved documents or needs tailored advice, it does not guess—it either asks a focused clarifying question (`QUALIFY_AND_CAPTURE`) or hands off to a human specialist (`ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION`).

### Journey B: Lead Qualification Without Form Fatigue (`FR-01`, `FR-03`, `FR-04`, `EC-03`)
1. Instead of pushing a rigid 10-field form upfront, the conversation naturally gathers what matters most over one or more turns:
   - Who they are and what they want (`intent`: buy, invest, sell/probate, rent, or partner)
   - Preferred area or property type (`area_or_type`)
   - Approximate `budget` and `timeline`
   - Preferred way to reach them (`contact`)
2. Based on these signals, the lead is marked **Hot**, **Warm**, or **Nurture** so agents focus on serious, timely opportunities first:
   - **Hot**: Clear purchase/investment intent with near-term timeline (e.g., within 3 months), stated budget/area, and reachable contact details (or explicit viewing request).
   - **Warm**: Genuine interest with partial details (e.g., area or budget shared, medium-term timeline of 3–6 months, or contact still being confirmed).
   - **Nurture**: Early-stage browsing, general FAQ questions, or longer/undefined timeline (6+ months).
3. Partner and Seller/Probate visitors are never forced through consumer buyer questions—they move directly to their appropriate handling or specialist handoff path.

### Journey C: Complex, Sensitive, or High-Priority Handoff (Human-in-the-Loop) (`FR-02`, `FR-04`, `EC-01`, `EC-02`, `EC-07`)
1. When a visitor asks about unverified prices/availability, legal/probate situations, or asks to speak with an advisor/broker/partner—or when the AI helper is slow or unavailable—the assistant stops guessing and routes to a human (`ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION`).
2. The human team receives a short, clear handoff brief summarizing what the visitor asked, what details were already captured, lead priority, and the chat context—so the visitor never has to repeat their story from scratch.

---

## 3. Business & Stakeholder Workflows

- **Visitor -> Assistant**: Visitor sends a message; the assistant identifies their role/intent, checks approved documents, updates lead details if shared, and returns one of four clear outcomes.
- **Assistant -> Downstream Operations / Alerts (`FR-05`)**: When a lead becomes qualified (`lead.qualified`), a conversation needs human review (`query.escalated`), or a viewing is requested (`viewing.requested`), the system sends a structured alert to downstream tools (such as `n8n`, CRM, or team notifications). If an external alert tool is temporarily down (`EC-04`), the visitor's conversation and saved lead details remain safe and intact while the failed alert is recorded for retry.
- **Operations / Agent Review**: Authorized agents review the handoff brief and captured lead details in internal views, take over follow-up directly, and can update lead priority or status as needed.
- **Founder / Operations Oversight**: Every turn records how long each step took and why each routing decision was made (without exposing raw personal details in operational logs), making it easy to spot slow steps or frequent escalations.

---

## 4. Role Interactions & Permissions

| Role | Can View | Can Trigger | Can Approve / Override | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Property Seeker / Buyer / Investor** | Approved property/process answers, source references, and their own conversation | Ask questions, share preferences/contact, request a viewing or human callback | None | Visitor access only; cannot view other leads or internal briefs. |
| **Seller / Probate Enquiry** | Safe guidance on next steps and confirmation of specialist handoff | Request specialist review / share enquiry details | None | Routed to human specialist; never given autonomous legal/probate advice. |
| **Partner / Agency / Broker** | Partner contact/handoff confirmation | Initiate partnership/broker enquiry | None | Bypasses consumer buyer qualification flow. |
| **Agent / Operations Reviewer** | Internal handoff briefs, qualified lead details, and escalation queue | Follow up with leads, claim/resolve escalations | Override lead priority (`Hot` / `Warm` / `Nurture`), update lead/escalation status | Protected internal access enforced server-side (`EC-08`), never just hidden in the UI. |
| **Founder / Admin** | All internal views, approved knowledge sources, timing summaries, and routing logs | Publish/expire approved documents, adjust routing/scoring rules | All overrides & policy changes | Full governance over approved content and operational rules. |

---

## 5. Human-in-the-Loop (HITL) Boundaries

- **Automated Scope**:
  - Answering factual questions strictly covered by current, approved documents with a source citation.
  - Naturally asking 1–2 follow-up questions to capture missing qualification details and updating lead priority (`Hot`, `Warm`, `Nurture`).
  - Logging step timings, routing decisions, and sending downstream event alerts.
- **Human Review Triggers**:
  - Any legal, estate, or probate advice request (`EC-02`).
  - Any request for binding or unverified price, discount, or live unit availability commitments (`EC-02`).
  - Missing, expired, or unapproved source evidence for a factual question (`EC-01`).
  - Partner/broker enquiries or visitors explicitly asking for a human advisor.
  - AI/model timeout or service failure (`EC-07`).
- **SLA & Fallback**:
  - Visitors routed to `ESCALATE_TO_HUMAN` immediately see a clear expectation that a specialist has received their summary, plus a safe contact or viewing option if they prefer to reach out directly.
  - If an external notification tool fails (`EC-04`), the escalation remains saved in the core queue for retry so no enquiry is lost.
- **Override Handling**:
  - Human agents can override lead priority or resolve an escalation directly; their decision takes precedence over automated scoring and is recorded in the audit trail.

---

## 6. Core Business & Routing Rules

| Rule ID | Condition (Plain Language) | Resulting Action / Route | Fallback | Mapped `FR-*` / `EC-*` |
| :--- | :--- | :--- | :--- | :--- |
| `DR-01` | Visitor asks a factual question clearly answered by an approved, non-expired document (with no restricted commitment). | `ANSWER_GROUNDED` — give source-backed answer + practical next step. | If evidence is missing/expired, switch to `DR-04`. | `FR-01`, `FR-02`, `FR-04` |
| `DR-02` | Buyer or investor shows interest, or sends ambiguous/partial details, and key qualification fields (`intent`, `budget`, `area_or_type`, `timeline`, `contact`) are missing. | `QUALIFY_AND_CAPTURE` — ask 1–2 focused questions, save progress, and update priority (`Hot` / `Warm` / `Nurture`). | If visitor declines to share details, offer a safe contact/viewing path (`SAFE_DEFLECTION`). | `FR-01`, `FR-03`, `FR-04`, `EC-03` |
| `DR-03` | Visitor asks for legal/probate advice, unverified price/availability promises, or is a Seller/Probate or Partner/Broker contact needing a specialist (safe, non-restricted general FAQs backed by fresh approved citations still return `ANSWER_GROUNDED`). | `ESCALATE_TO_HUMAN` — prepare concise handoff brief + alert human team (`query.escalated`). | If alert delivery fails, keep brief saved and queue retry (`EC-04`). | `FR-01`, `FR-02`, `FR-04`, `FR-05`, `EC-02` |
| `DR-04` | Approved evidence is missing/expired for a factual question, or request falls outside assistant boundaries. | `SAFE_DEFLECTION` (or `ESCALATE_TO_HUMAN` if high-intent) — state boundary politely + offer safe contact or viewing path. | Never guess or invent facts. | `FR-02`, `FR-04`, `EC-01` |
| `DR-05` | Visitor submits an empty, malformed, or invalid message. | Reject cleanly with a polite validation prompt; zero lead changes or alerts triggered. | Safe error logged without personal details. | `EC-05` |
| `DR-06` | Duplicate or replayed submission arrives with the same request or event key. | Ignore duplicate side effects; do not double-book viewings or send repeat escalation alerts. | Return prior safe outcome. | `EC-06` |
| `DR-07` | AI/model response times out or fails. | Fall back safely to `ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION`, record timing + safe error details, and never fabricate an answer. | Offer direct contact/viewing path. | `FR-04`, `NFR-02`, `EC-07` |
| `DR-08` | Unauthenticated or unauthorized caller tries to open internal agent/handoff views or actions. | Reject access server-side; expose zero lead or brief data. | Log safe denial event. | `NFR-03`, `EC-08` |

---

## 7. What Success Looks Like for the Business

- Visitors get fast, accurate answers instead of dead ends or guesswork.
- Agents receive qualified leads and clear handoff summaries instead of raw, context-free messages.
- The founder and operations team can see where requests slow down or escalate and improve workflows step by step.
