# System Architecture & Layer Boundaries (`001-grounded-real-estate-routing`)

## 1. Core Principle: Authoritative Backend vs. Advisory AI
The system separates deterministic business authority (`apps/api`) from probabilistic AI assistance (`apps/ai`), sharing strict contracts via `packages/shared`.

* **`packages/shared` (Shared Contracts):** Single source of truth for request/response payloads, enums (`PersonaRole`, `RoutingAction`, `LeadPriority`), `QualificationSignals`, `handoffBrief`, `StepTimingsMs`, and versioned domain events.
* **`apps/api` (Backend Authority — The Gatekeeper & System of Record):** Receives all external traffic, validates inputs, enforces replay safety, calls `apps/ai` as an advisor, applies deterministic policy and routing rules, persists state, writes PII-safe logs, and emits downstream events.
* **`apps/ai` (Advisory Layer — The Assistant):** Never receives public traffic directly, never writes to the database, and never triggers external actions. It classifies intent/persona, retrieves approved non-expired knowledge chunks, and drafts responses within strict timeouts.

---

## 2. End-to-End Turn Flow

```mermaid
sequenceDiagram
    participant Client as Visitor / Web
    participant API as apps/api (Authority)
    participant AI as apps/ai (Advisory)
    participant DB as Store & Outbox

    Client->>API: POST /api/v1/turns (message, idempotencyKey)
    API->>API: 1. Validate schema & check idempotency

    API->>AI: 2. classifyTurn + retrieveApprovedSources
    AI->>DB: Read approved, non-expired docs
    DB-->>AI: Matching chunks
    AI-->>API: Advisory persona, signals & citations

    API->>API: 3. Policy gate, lead priority & RoutingAction

    API->>AI: 4. draftResponse (chosen RoutingAction + context)
    AI-->>API: Draft reply / handoff summary (or API safe fallback)

    API->>DB: 5. Save session/lead/escalation, PII-safe audit log & outbox event
    API-->>Client: TurnResponse (action, priority, replyText, citations, timingsMs)
```

1. **Ingress & Validation (`apps/api`):** `POST /api/v1/turns` validates payload schema (`validateTurnRequest`), checks operator permissions where applicable, and locks `idempotencyKey` + `sessionId` so retries replay safely without duplicating AI calls or side effects.
2. **Advisory Inputs (`apps/api` → `apps/ai`):**
   * `classifyTurn`: Infers visitor persona (`BUYER`, `INVESTOR`, `SELLER_PROBATE`, `PARTNER_BROKER`, `GENERAL_FAQ`) and extracts `QualificationSignals` (`budgetRange`, `areaOrType`, `timeline`, `intent`).
   * `retrieveApprovedSources`: Queries approved knowledge chunks where `approved = true` and `expiresAt > now()`.
3. **Policy Gate & Deterministic Routing (`apps/api`):** Evaluates rules in strict precedence and scores lead priority (`HOT` / `WARM` / `NURTURE`):
   * `ESCALATE_TO_HUMAN`: Triggered first on AI timeout/failure, policy/legal/probate risk, specialist personas (`SELLER_PROBATE`, `PARTNER_BROKER`), or explicit human/viewing request.
   * `SAFE_DEFLECTION`: Triggered when no policy block applies, but fresh approved evidence is missing or expired.
   * `ANSWER_GROUNDED`: Triggered when fresh, approved evidence backs the answer and no escalation applies.
   * `QUALIFY_AND_CAPTURE`: Default path for safe buyer/investor turns where key qualification signals are still missing (asks 1–2 focused questions).
4. **Response Drafting (`apps/api` → `apps/ai`):**
   * `draftResponse` (alias `draftReply`): Receives the authoritative `RoutingAction` and context from `apps/api` to draft the grounded reply with citations or a structured `handoffBrief`. If drafting times out or fails, `apps/api` falls back to a deterministic safe template.
5. **Persistence & Downstream Events (`apps/api`):**
   * Saves session state, lead priority (`HOT` / `WARM` / `NURTURE`), escalation `handoffBrief`, and follow-up contact details in isolated lead tables.
   * Writes operational/audit logs (`sessionId`, `action`, `priority`, `StepTimingsMs`, error codes) with all raw PII redacted.
   * Dispatches versioned domain events (`lead.qualified`, `query.escalated`, `viewing.requested`) with a unique `eventId` and delivery/retry status so downstream consumers (`n8n`, CRM, alerts) remain idempotent.