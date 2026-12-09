# Feature Specification (Stage 1) — 001-grounded-real-estate-routing: Grounded Real Estate Q&A, Qualification & Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **Slug**: `grounded-real-estate-routing`
- **Owner**: Prashant Sahni (Nuvortiq)
- **Status**: `Approved`
- **Created**: `2026-12-09`
- **Approved By**: `Prashant Sahni (2026-12-09)`
- **Project Baseline**: [`01-project-spec.md`](../../project/01-project-spec.md) *(MVP Baseline Scope Note: `001-grounded-real-estate-routing` serves as the MVP baseline for this project; `docs/sdd/project/` baseline docs are explicitly deferred/waived for now unless needed later.)*

---

## 1. Business Problem & Goal

- **Problem Statement**: Real estate enquiries arrive across web chat, landing pages, and messaging channels with varying goals and urgency levels—ranging from casual property/FAQ checks to serious buyers, NRI/out-of-state investors, sellers/probate enquiries, and partner requests. Answering everything with a generic chatbot risks unverified price, availability, or legal/probate claims, while slow or unstructured follow-ups cause high-intent leads to go cold or reach agents without context.
- **Goal / Outcome**: Deliver a grounded real estate Q&A, conversational qualification, and deterministic routing assistant that answers factual questions strictly from approved documents with citations, naturally qualifies and scores leads (`Hot`, `Warm`, `Nurture`), hands off complex or urgent enquiries to human agents with a concise brief, and emits versioned events with full step-level timing and PII-safe audit logs.
- **Success Metrics**:
  - `SM-01`: 100% of `ANSWER_GROUNDED` responses cite at least one approved source document and make zero unverified price, availability, legal, or probate commitments.
  - `SM-02`: 100% of out-of-policy or unsupported factual queries route deterministically to `ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION`.
  - `SM-03`: 100% of conversation turns persist step-level timing (`durationMs`) and structured, PII-safe routing decision logs.
  - `SM-04`: 100% of `lead.qualified`, `query.escalated`, and `viewing.requested` triggers emit a versioned event with a unique `event_id`.

---

## 2. Target Users & Personas

| Persona | Interaction with Feature | Goals & Scope / Permissions |
| :--- | :--- | :--- |
| **Property Seeker / Buyer / Investor** (including NRI / cross-border) | Engages via conversational enquiry interface to ask property/project/process questions, share preferences, and request shortlists or viewings. | Wants accurate property/project/process info, shortlist or viewing next steps, and quick help. Unauthenticated/visitor scope; read-only access to approved public/published property content. |
| **Seller / Probate or Complex Enquiry** | Initiates enquiry involving property sale, estate/probate, or sensitive legal/commercial circumstances. | Needs careful handling without guessing legal/estate rules and a clean handoff to a specialist. Visitor scope; routed to specialist escalation rather than autonomous advice. |
| **Partner / Agency / Broker Contact** | Reaches out regarding partnerships, agency collaboration, or broker enquiries. | Needs clear routing without getting stuck in a consumer buyer qualification flow. Visitor scope; routed to partner handling/escalation path. |
| **Agent / Operations Reviewer** | Receives escalated handoff briefs, qualified lead records, and downstream notifications/events. | Needs a concise summary/brief, captured lead details, and escalation context so they do not have to ask the visitor to repeat everything. Authenticated internal/operator scope (enforced server-side). |

---

## 3. Functional Requirements (`FR-*`)

| ID | Priority | Requirement | Notes |
| :--- | :--- | :--- | :--- |
| `FR-01` | Must | **Role & Intent Classification**: The system must detect the visitor's persona/role (`Buyer`, `Investor`, `Seller/Probate`, `Partner`, `General FAQ`) and primary intent across each turn of the conversation. | Must update or refine classification as new conversational context arrives rather than locking permanently on turn 1. |
| `FR-02` | Must | **Grounded Knowledge Retrieval & Policy Gate**: The system must answer factual questions using only approved documents/sources with explicit source citations, and must block unverified price, availability, legal, or probate guarantees. | Policy gate evaluates evidence presence, approval/freshness status, and restricted commitment topics before generating a factual answer. |
| `FR-03` | Must | **Conversational Qualification & Scoring**: The system must naturally capture key qualification signals (`intent`, `budget`, `area_or_type`, `timeline`, `contact`) across conversation turns and assign a lead priority (`Hot`, `Warm`, `Nurture`) without forcing a rigid upfront form. | Signals are incrementally merged into session/lead state; Partner and Seller/Probate roles are not forced through consumer buyer questions. |
| `FR-04` | Must | **Deterministic Routing Decision**: The system must output exactly one of four explicit routing actions per turn: `ANSWER_GROUNDED` (approved answer + citation + next step), `QUALIFY_AND_CAPTURE` (ask for missing key details + save lead state), `ESCALATE_TO_HUMAN` (prepare a concise handoff brief + queue/alert for human review), or `SAFE_DEFLECTION` (state boundary clearly + provide a safe contact/viewing path). | Routing decision must follow deterministic policy rules based on role, intent, grounding result, and qualification state. |
| `FR-05` | Must | **Event Emission & Observability**: The system must emit versioned events (`lead.qualified`, `query.escalated`, `viewing.requested`) with a unique `event_id` for downstream consumers (such as `n8n`), and record per-step timing (`durationMs`), routing decisions, and PII-safe audit logs on every turn. | Events must be versioned (e.g., `schemaVersion`) and traceable via `correlationId` and `event_id`. |

---

## 4. Non-Functional Requirements (`NFR-*`)

| ID | Category | Measurable Target | Verification Method |
| :--- | :--- | :--- | :--- |
| `NFR-01` | Simplicity & Modularity | Code is organized into small, readable, single-purpose functions separated cleanly across `apps/web`, `apps/api`, `apps/ai`, and `packages/shared` with zero cross-layer boundary violations. | Static/import boundary checks + code review |
| `NFR-02` | Latency & Timing Visibility | Every turn measures and logs per-step durations (`classifyMs`, `retrieveOrGateMs`, `scoreMs`, `draftMs`, `totalMs`). Deterministic logic is used instead of sequential LLM calls wherever rules suffice. Target p95 latency budgets to be confirmed in `Q-04`. | Structured timing logs + integration tests |
| `NFR-03` | Privacy & Safety | Zero unredacted sensitive PII (e.g., email, phone, personal identifiers) or secrets written to operational/audit logs; zero fabricated facts or unapproved claims when approved evidence is missing. | Automated PII-redaction & safety/grounding tests + security review |

---

## 5. Edge Cases & Safe-Stop Rules (`EC-*`)

| ID | Scenario | Expected System Behavior |
| :--- | :--- | :--- |
| `EC-01` | **Missing or Expired/Unapproved Evidence**: Visitor asks a factual question with no matching approved or non-expired document. | Do not guess or invent facts; route deterministically to `ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION` with a clear boundary statement. |
| `EC-02` | **Legal, Probate, or Price/Availability Commitments**: Visitor requests legal/estate/probate advice or a binding price/availability guarantee. | Block autonomous commitment and trigger `ESCALATE_TO_HUMAN` (with handoff brief) or `SAFE_DEFLECTION` rather than providing unverified guidance. |
| `EC-03` | **Ambiguous or Partial User Input**: Visitor sends vague, incomplete, or multi-intent input without clear role, budget, or timeline. | Ask a focused clarifying question or offer clear choices instead of assuming intent, budget, or timeline. |
| `EC-04` | **Downstream Webhook / Integration Failure**: Downstream consumer (e.g., `n8n` webhook) times out, returns 5xx, or is unreachable. | Record failure and retry state cleanly; keep core conversation session, qualification state, and routing response intact without failing the user turn. |
| `EC-05` | **Bad, Malformed, or Empty Request Payload**: Request is missing required fields, has an empty message, or contains invalid schema types. | Reject cleanly at the `apps/api` boundary with a structured `400` validation error, safe (PII-free) logging, and zero state mutations or emitted events. |
| `EC-06` | **Duplicate Turn or Webhook Replay**: Identical request or event is retried or replayed with the same request/idempotency or `event_id` key. | Handle idempotently so bookings, actions, escalation alerts, and downstream side effects are never duplicated. |
| `EC-07` | **AI/LLM Provider Timeout or Failure**: Upstream AI/LLM service times out, rate-limits, or returns an error. | Trigger a safe fallback (`ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION`), record step timing (`durationMs`) and safe error details, and never fabricate a grounded answer. |
| `EC-08` | **Unauthorized Access to Agent / Operator Views or Actions**: Unauthenticated or non-operator caller attempts to access internal briefs, leads, or operator actions. | Reject server-side in `apps/api` (`401`/`403`) without leaking lead data; never rely solely on UI hiding. |

---

## 6. Out-of-Scope Boundaries (MVP)

Explicitly excluded from `001-grounded-real-estate-routing`:
- Full multi-tenant enterprise ERP/CRM replacement.
- Autonomous final legal, financial, tax, or investment advice.
- Heavy external APM/monitoring suites (e.g., Datadog, Grafana) in the initial MVP.
- Live third-party MLS/portal real-time inventory synchronization (only approved/ingested documents are queried in MVP).

---

## 7. Testable Acceptance Criteria (`AC-*`)

| ID | Mapped `FR-*` / `EC-*` | Verification (`Given / When / Then`) |
| :--- | :--- | :--- |
| `AC-01` | `FR-01`, `FR-02`, `FR-04` | **Given** an approved, non-expired document covers the visitor's factual property/process question, **When** the visitor submits the question, **Then** the system returns routing action `ANSWER_GROUNDED` with a grounded response citing the approved source reference and a relevant next step. |
| `AC-02` | `FR-02`, `FR-04`, `EC-01`, `EC-02` | **Given** a visitor asks a question lacking approved/valid evidence or requests legal, probate, or unverified price/availability commitments, **When** the turn is processed, **Then** the system does not fabricate facts or commitments and routes deterministically to `ESCALATE_TO_HUMAN` (with a concise handoff brief) or `SAFE_DEFLECTION`. |
| `AC-03` | `FR-01`, `FR-03`, `FR-04`, `EC-03` | **Given** a buyer or investor shares qualification signals (`intent`, `budget`, `area_or_type`, `timeline`, `contact`) across one or more turns, **When** each turn is processed, **Then** the system incrementally updates captured qualification fields, assigns/updates lead priority (`Hot`, `Warm`, or `Nurture`) without forcing an upfront form, and asks focused clarifying questions (`QUALIFY_AND_CAPTURE`) when key details are missing or ambiguous. |
| `AC-04` | `FR-05`, `NFR-02`, `NFR-03`, `EC-04` | **Given** any valid conversation turn (including turns that qualify a lead, escalate a query, or request a viewing), **When** the turn completes, **Then** the system records per-step timing (`classifyMs`, `retrieveOrGateMs`, `scoreMs`, `draftMs`, `totalMs`) and a PII-safe routing decision log, emits a versioned event (`lead.qualified`, `query.escalated`, or `viewing.requested`) with a unique `event_id`, and keeps core session/routing state intact if downstream webhook delivery fails. |
| `AC-05` | `EC-05` | **Given** a bad, malformed, or empty request payload is sent to the API, **When** the request is validated at the boundary, **Then** the system rejects it cleanly with a structured `400` validation error, logs safe error details without raw PII, and performs zero state mutations or event emissions. |
| `AC-06` | `EC-06` | **Given** a duplicate or replayed request/event arrives with an already-processed request/idempotency key or `event_id`, **When** the system processes it, **Then** it handles the replay idempotently without duplicating bookings, lead actions, or emitted downstream side effects. |
| `AC-07` | `FR-02`, `FR-04`, `NFR-02`, `NFR-03`, `EC-07` | **Given** the AI/LLM provider times out or fails during a turn, **When** the failure is caught, **Then** the system does not fabricate a grounded answer, routes to a safe fallback (`ESCALATE_TO_HUMAN` or `SAFE_DEFLECTION`), and logs step timing (`durationMs`) alongside safe error details. |
| `AC-08` | `NFR-03`, `EC-08` | **Given** an unauthenticated or unauthorized caller requests internal agent/operator views or actions, **When** `apps/api` evaluates the request, **Then** access is rejected server-side (`401`/`403`) with zero lead or brief data exposed, independent of any UI controls. |

---

## 8. Open Questions & Assumptions

### Open Questions
- [x] `Q-01` (**Project Baseline Gate — Resolved**): `001-grounded-real-estate-routing` serves as the MVP baseline for this project; `docs/sdd/project/` baseline docs are deferred/waived for now unless explicitly needed later.
- [ ] `Q-02` (**Scoring Thresholds**): Do you have specific business rules for `Hot` vs. `Warm` vs. `Nurture` (for example, `Hot` = explicit timeline <= 3 months + budget + contact), or should we propose concrete deterministic scoring thresholds in Stage 2 (`02-non-technical-design.md`) for your sign-off?
- [ ] `Q-03` (**MVP Channels & UI Scope**): For the MVP, should `apps/web` include a chat widget / demo web chat UI + a lightweight Agent Escalation/Lead Review view, or API-first with a minimal web chat client?
- [ ] `Q-04` (**Tech Stack & Latency Budgets**): What stack do you want for `apps/web`, `apps/api`, `apps/ai`, and `packages/shared` (e.g., TypeScript/Node/Next.js/Zod across all layers, or Python/FastAPI for `apps/ai`), and do you have a target p95 `totalMs` budget for `NFR-02`? (Can also be finalized at Stage 3 HLD.)

### Assumptions
- **A-01**: Approved knowledge documents for the MVP will be stored in a structured, versioned/approved document store or curated local corpus with metadata (`docId`, `title`, `approved`, `expiresAt`, `sourceUrl`/`ref`).
- **A-02**: Downstream event consumers (such as `n8n`) will receive HTTP webhook payloads with an `event_id`, `eventType`, `schemaVersion`, and `correlationId`.
- **A-03**: Personal contact details (`contact` such as email/phone) are persisted only in the designated lead store and redacted/tokenized in operational and audit logs.
