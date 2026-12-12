/**
 * Core shared domain types, enums, and versioned event contracts for
 * 001-grounded-real-estate-routing.
 *
 * Layer boundary rule (AGENTS.md §2):
 * `packages/shared` has ZERO dependencies on `apps/*`.
 */

/**
 * Supported visitor persona roles detected across conversation turns (`FR-01`).
 */
export const PERSONA_ROLES = [
  "BUYER",
  "INVESTOR",
  "SELLER_PROBATE",
  "PARTNER_BROKER",
  "GENERAL_FAQ",
] as const;

export type PersonaRole = (typeof PERSONA_ROLES)[number];

/**
 * Deterministic backend routing actions (`FR-04`), ordered by precedence in the policy gate.
 */
export const ROUTING_ACTIONS = [
  "ESCALATE_TO_HUMAN",
  "SAFE_DEFLECTION",
  "ANSWER_GROUNDED",
  "QUALIFY_AND_CAPTURE",
] as const;

export type RoutingAction = (typeof ROUTING_ACTIONS)[number];

/**
 * Deterministic lead priority tiers (`FR-03`).
 */
export const LEAD_PRIORITIES = ["HOT", "WARM", "NURTURE"] as const;

export type LeadPriority = (typeof LEAD_PRIORITIES)[number];

/**
 * Versioned domain event names emitted to downstream consumers (`FR-05`).
 */
export const EVENT_NAMES = [
  "lead.qualified",
  "query.escalated",
  "viewing.requested",
] as const;

export type EventName = (typeof EVENT_NAMES)[number];

/**
 * Current schema version for all emitted domain events (`FR-05`).
 */
export const EVENT_SCHEMA_VERSION = "1.0" as const;
export type EventSchemaVersion = typeof EVENT_SCHEMA_VERSION;

/**
 * Visitor intent values stored in qualification signals (`FR-03`).
 */
export const QUALIFICATION_INTENTS = [
  "BUY",
  "INVEST",
  "SELL_PROBATE",
  "RENT",
  "PARTNER",
] as const;

export type QualificationIntent = (typeof QUALIFICATION_INTENTS)[number];

/**
 * Supported inbound conversation channels (`TurnRequest.channel`).
 */
export const TURN_CHANNELS = ["WEB_CHAT", "WHATSAPP", "FORM"] as const;

export type TurnChannel = (typeof TURN_CHANNELS)[number];

/**
 * Lifecycle status of a human-in-the-loop escalation (`escalations.status`).
 */
export const ESCALATION_STATUSES = ["OPEN", "CLAIMED", "RESOLVED"] as const;

export type EscalationStatus = (typeof ESCALATION_STATUSES)[number];

/**
 * Server-side operator RBAC roles allowed on `/api/v1/operator/*` (`EC-08`).
 */
export const OPERATOR_ROLES = ["AGENT", "ADMIN"] as const;

export type OperatorRole = (typeof OPERATOR_ROLES)[number];

/**
 * Outbox webhook delivery lifecycle states (`EC-04`).
 */
export const EVENT_DELIVERY_STATUSES = [
  "PENDING",
  "DELIVERED",
  "FAILED_RETRYABLE",
  "DEAD_LETTER",
] as const;

export type EventDeliveryStatus = (typeof EVENT_DELIVERY_STATUSES)[number];

/**
 * Standardized API error codes returned by `apps/api` (`EC-05`, `EC-08`).
 */
export const API_ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "INTERNAL_ERROR",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/**
 * Structured PII-free audit log event types (`LLD §7.2`).
 */
export const AUDIT_EVENT_TYPES = [
  "decision.routed",
  "event.enqueued",
  "webhook.delivery_failed",
  "operator.override_recorded",
  "auth.denied",
] as const;

export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

/**
 * Incrementally captured visitor qualification signals (`FR-03`).
 * Strictly PII-safe: raw contact details are isolated in `leads.contact_value`,
 * while only `contactProvided` is exposed here.
 */
export interface QualificationSignals {
  intent?: QualificationIntent;
  budgetRange?: string;
  areaOrType?: string;
  timeline?: string;
  contactProvided?: boolean;
}

/**
 * Per-step monotonic timing breakdown in milliseconds (`NFR-02`, `LLD §7.1`).
 */
export interface StepTimingsMs {
  validateAndDedupeMs: number;
  classifyMs: number;
  retrieveAndGateMs: number;
  scoreAndRouteMs: number;
  draftMs: number;
  persistAndEmitMs: number;
  totalMs: number;
}

/**
 * Reference to an approved, non-expired knowledge document (`FR-02`).
 */
export interface Citation {
  sourceId: string;
  title: string;
}

/**
 * Inbound visitor turn payload for `POST /api/v1/turns` (`LLD §2.1`, `§3.1`).
 */
export interface TurnRequest {
  sessionId: string;
  idempotencyKey: string;
  message: string;
  channel: TurnChannel;
}

/**
 * Structured, PII-safe context brief persisted and surfaced on `ESCALATE_TO_HUMAN`
 * turns so authorized operators have immediate context (`FR-04`, `EC-08`).
 */
export interface HandoffBrief {
  escalationId: string;
  sessionId: string;
  role: PersonaRole;
  priority: LeadPriority;
  reason: string;
  summary: string;
  capturedSignals: QualificationSignals;
  /** PII-redacted snippet of the latest visitor message. */
  latestMessageContext: string;
  status?: EscalationStatus;
  assignedTo?: string;
  /** ISO-8601 UTC timestamp. */
  createdAt: string;
}

/**
 * Outbound response returned by `POST /api/v1/turns` (`LLD §2.1`, `§3.1`).
 * Includes the backend-authoritative `action`, `priority`, grounded `replyText`
 * and `citations`, optional structured `handoffBrief` when escalating, and `timingsMs`.
 */
export interface TurnResponse {
  sessionId: string;
  action: RoutingAction;
  priority: LeadPriority;
  replyText: string;
  citations: Citation[];
  handoffRequired: boolean;
  handoffBrief?: HandoffBrief;
  timingsMs: StepTimingsMs;
}

/**
 * Curated knowledge document queried read-only by `apps/ai` (`FR-02`).
 */
export interface ApprovedSourceDoc {
  sourceId: string;
  title: string;
  content: string;
  approved: boolean;
  /** ISO-8601 UTC expiration timestamp. */
  expiresAt: string;
  tags: string[];
}

/**
 * Request body for `PATCH /api/v1/operator/escalations/:escalationId` (`LLD §3.3`).
 */
export interface OperatorPatchRequest {
  status?: "CLAIMED" | "RESOLVED";
  priorityOverride?: LeadPriority;
  note?: string;
}

/**
 * PII-safe operator projection of a lead (`GET /api/v1/operator/leads`, `LLD §3.2`).
 * Raw contact details remain isolated in `leads.contact_value` and are never returned here.
 */
export interface LeadSummary {
  leadId: string;
  sessionId: string;
  intent?: QualificationIntent;
  budgetRange?: string;
  areaOrType?: string;
  timeline?: string;
  contactProvided: boolean;
  priority: LeadPriority;
  priorityOverrideBy?: string;
  /** ISO-8601 UTC timestamp. */
  updatedAt: string;
}

/**
 * Paginated/collection response for `GET /api/v1/operator/escalations` and
 * `GET /api/v1/operator/leads` (`LLD §3.2`).
 */
export interface OperatorListResponse<TItem> {
  items: TItem[];
  correlationId: string;
}

export type OperatorEscalationsResponse = OperatorListResponse<HandoffBrief>;
export type OperatorLeadsResponse = OperatorListResponse<LeadSummary>;

/**
 * Outbox delivery tracking record (`event_outbox` / `audit_logs.emitted_events_json`).
 */
export interface EventDeliveryRecord {
  /** Matches `VersionedEventEnvelope.eventId` (UUIDv4, stored as `event_id` in `event_outbox`). */
  eventId: string;
  eventName: EventName;
  deliveryStatus: EventDeliveryStatus;
  attemptCount: number;
  lastErrorCode?: string;
  /** ISO-8601 UTC timestamp for next scheduled retry, if applicable. */
  nextRetryAt?: string;
}

/**
 * Versioned domain event envelope emitted for downstream consumers (`FR-05`, `LLD §2.1`).
 * All payloads must be strictly PII-safe; raw contact values stay isolated in the Lead Store.
 */
export interface VersionedEventEnvelope<
  TEventName extends EventName = EventName,
  TPayload = Record<string, unknown>,
> {
  /** Unique UUIDv4 event identifier (maps to `event_outbox.event_id`). */
  eventId: string;
  eventName: TEventName;
  schemaVersion: EventSchemaVersion;
  correlationId: string;
  /** ISO-8601 UTC timestamp when the event occurred. */
  occurredAt: string;
  sessionId: string;
  payload: TPayload;
}

/**
 * Payload for `lead.qualified` events (`FR-03`, `FR-05`).
 */
export interface LeadQualifiedPayload {
  leadId: string;
  role: PersonaRole;
  priority: LeadPriority;
  previousPriority?: LeadPriority;
  capturedSignals: QualificationSignals;
}

/**
 * Payload for `query.escalated` events (`FR-04`, `FR-05`, `EC-01`, `EC-02`, `EC-07`).
 */
export interface QueryEscalatedPayload {
  escalationId: string;
  role: PersonaRole;
  priority: LeadPriority;
  reason: string;
  handoffBrief: HandoffBrief;
  fallbackUsed?: boolean;
}

/**
 * Payload for `viewing.requested` events (`FR-04`, `FR-05`).
 */
export interface ViewingRequestedPayload {
  escalationId: string;
  role: PersonaRole;
  priority: LeadPriority;
  propertyReference?: string;
  preferredWindow?: string;
  capturedSignals: QualificationSignals;
  handoffBrief: HandoffBrief;
}

export type LeadQualifiedEvent = VersionedEventEnvelope<
  "lead.qualified",
  LeadQualifiedPayload
>;

export type QueryEscalatedEvent = VersionedEventEnvelope<
  "query.escalated",
  QueryEscalatedPayload
>;

export type ViewingRequestedEvent = VersionedEventEnvelope<
  "viewing.requested",
  ViewingRequestedPayload
>;

/**
 * Discriminated union of all strongly-typed versioned domain events.
 */
export type DomainEvent =
  | LeadQualifiedEvent
  | QueryEscalatedEvent
  | ViewingRequestedEvent;

/**
 * Field-level validation error detail.
 */
export interface ApiErrorDetail {
  field: string;
  issue: string;
}

/**
 * Standardized safe API error response (`LLD §2.1`, `EC-05`, `EC-08`).
 */
export interface ApiErrorResponse {
  error: {
    code: ApiErrorCode;
    message: string;
    correlationId: string;
    details?: ApiErrorDetail[];
  };
}
