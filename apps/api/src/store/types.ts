/**
 * Persistence contracts and record shapes for `apps/api` (`T-10`, `LLD §2.2`).
 *
 * Isolates raw visitor contact exclusively in `LeadRecord.contactValue`
 * (`leads.contact_value`) and excludes it from all operational/audit/outbox records.
 */

import type { DocumentSearchReader } from "@nuvortiq/ai";
import type {
  ApprovedSourceDoc,
  AuditEventType,
  EscalationStatus,
  EventDeliveryRecord,
  EventDeliveryStatus,
  EventName,
  EventSchemaVersion,
  HandoffBrief,
  LeadPriority,
  PersonaRole,
  QualificationIntent,
  QualificationSignals,
  RoutingAction,
  StepTimingsMs,
  TurnChannel,
} from "@nuvortiq/shared";
import type { IdempotencyStore } from "../middleware/idempotency.js";

/** Lifecycle status tracked in `sessions.status` (`LLD §4.1`). */
export type SessionStatus = "ACTIVE" | "QUALIFIED" | "ESCALATED" | "RESOLVED";

/** Row model for `sessions` (`LLD §2.2`). */
export interface SessionRecord {
  sessionId: string;
  channel: TurnChannel;
  role: PersonaRole;
  turnCount: number;
  status: SessionStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * Row model for `leads` (`LLD §2.2`).
 * `contactValue` is the ONLY persisted location for raw visitor contact PII (`NFR-03`).
 */
export interface LeadRecord {
  leadId: string;
  sessionId: string;
  intent?: QualificationIntent;
  budgetRange?: string;
  areaOrType?: string;
  timeline?: string;
  /** Isolated raw contact (`leads.contact_value`). Never log or emit to outbox/audits. */
  contactValue?: string;
  contactProvided: boolean;
  priority: LeadPriority;
  priorityOverrideBy?: string;
  updatedAt: string;
}

/** PII-safe operator projection of a lead (`GET /api/v1/operator/leads`). */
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
  updatedAt: string;
}

/** Row model for `escalations` (`LLD §2.2`). Strictly PII-free. */
export interface EscalationRecord {
  escalationId: string;
  sessionId: string;
  role: PersonaRole;
  priority: LeadPriority;
  reason: string;
  summary: string;
  capturedSignals: QualificationSignals;
  latestMessageContext: string;
  status: EscalationStatus;
  assignedTo?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/** Row model for `event_outbox` (`LLD §2.2`). Strictly PII-free. */
export interface OutboxEventRecord {
  eventId: string;
  eventName: EventName;
  schemaVersion: EventSchemaVersion;
  correlationId: string;
  sessionId: string;
  payload: Record<string, unknown>;
  deliveryStatus: EventDeliveryStatus;
  attemptCount: number;
  lastErrorCode?: string;
  nextRetryAt?: string;
  createdAt: string;
}

/** Summary of an emitted event attached to `decision.routed` audit records (`LLD §7.2`). */
export interface AuditedEmittedEvent {
  eventId: string;
  eventName: EventName;
  deliveryStatus: EventDeliveryStatus;
}

/** Row model for `audit_logs` (`LLD §2.2`, `§7.2`). Strictly PII-free. */
export interface AuditLogRecord {
  auditId: string;
  correlationId: string;
  sessionId?: string;
  eventType: AuditEventType;
  actor: string;
  role?: PersonaRole;
  action?: RoutingAction;
  priority?: LeadPriority;
  ruleId?: string;
  citedSourceIds?: string[];
  emittedEvents?: AuditedEmittedEvent[];
  fallbackUsed?: boolean;
  errorCode?: string;
  timingsMs?: StepTimingsMs;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

/** Row model for `approved_documents` (`LLD §2.2`). */
export interface ApprovedDocumentRecord extends ApprovedSourceDoc {
  updatedAt: string;
}

/** Atomic unit of work committed at the end of a processed visitor turn (`T-10`, `T-12`). */
export interface TurnTransactionInput {
  session: SessionRecord;
  lead: LeadRecord;
  escalation?: EscalationRecord;
  outboxEvents: OutboxEventRecord[];
  auditLogs: AuditLogRecord[];
}

export interface EscalationListFilter {
  status?: EscalationStatus;
  priority?: LeadPriority;
}

export interface LeadListFilter {
  priority?: LeadPriority;
}

export interface AuditLogFilter {
  correlationId?: string;
  sessionId?: string;
  eventType?: AuditEventType;
}

export interface OutboxEventUpdate {
  deliveryStatus: EventDeliveryStatus;
  attemptCount: number;
  lastErrorCode?: string;
  nextRetryAt?: string;
}

export interface EscalationPatch {
  status?: "CLAIMED" | "RESOLVED";
  priorityOverride?: LeadPriority;
  assignedTo?: string;
  note?: string;
  updatedAt: string;
}

/**
 * Converts a persisted `LeadRecord` into strictly PII-safe `QualificationSignals`
 * (never exposing `contactValue`).
 */
export function leadRecordToSignals(lead?: LeadRecord | null): QualificationSignals {
  if (!lead) {
    return {};
  }
  const signals: QualificationSignals = {};
  if (lead.intent !== undefined) signals.intent = lead.intent;
  if (lead.budgetRange !== undefined) signals.budgetRange = lead.budgetRange;
  if (lead.areaOrType !== undefined) signals.areaOrType = lead.areaOrType;
  if (lead.timeline !== undefined) signals.timeline = lead.timeline;
  if (lead.contactProvided) signals.contactProvided = true;
  return signals;
}

/**
 * Projects a `LeadRecord` into a PII-safe `LeadSummary` (omitting `contactValue`).
 */
export function toLeadSummary(lead: LeadRecord): LeadSummary {
  const summary: LeadSummary = {
    leadId: lead.leadId,
    sessionId: lead.sessionId,
    contactProvided: lead.contactProvided,
    priority: lead.priority,
    updatedAt: lead.updatedAt,
  };
  if (lead.intent !== undefined) summary.intent = lead.intent;
  if (lead.budgetRange !== undefined) summary.budgetRange = lead.budgetRange;
  if (lead.areaOrType !== undefined) summary.areaOrType = lead.areaOrType;
  if (lead.timeline !== undefined) summary.timeline = lead.timeline;
  if (lead.priorityOverrideBy !== undefined) {
    summary.priorityOverrideBy = lead.priorityOverrideBy;
  }
  return summary;
}

/**
 * Projects an `EscalationRecord` into a `HandoffBrief` DTO (`packages/shared`).
 */
export function toHandoffBrief(record: EscalationRecord): HandoffBrief {
  const brief: HandoffBrief = {
    escalationId: record.escalationId,
    sessionId: record.sessionId,
    role: record.role,
    priority: record.priority,
    reason: record.reason,
    summary: record.summary,
    capturedSignals: structuredClone(record.capturedSignals),
    latestMessageContext: record.latestMessageContext,
    status: record.status,
    createdAt: record.createdAt,
  };
  if (record.assignedTo !== undefined) {
    brief.assignedTo = record.assignedTo;
  }
  return brief;
}

/**
 * Projects an `OutboxEventRecord` into an `EventDeliveryRecord` (`packages/shared`).
 */
export function toEventDeliveryRecord(record: OutboxEventRecord): EventDeliveryRecord {
  const delivery: EventDeliveryRecord = {
    eventId: record.eventId,
    eventName: record.eventName,
    deliveryStatus: record.deliveryStatus,
    attemptCount: record.attemptCount,
  };
  if (record.lastErrorCode !== undefined) {
    delivery.lastErrorCode = record.lastErrorCode;
  }
  if (record.nextRetryAt !== undefined) {
    delivery.nextRetryAt = record.nextRetryAt;
  }
  return delivery;
}

/**
 * Repository contract implemented by both `MemoryStore` and `PostgresStore` (`T-10`).
 * Also satisfies `IdempotencyStore` (`EC-06`) and `DocumentSearchReader` (`FR-02`).
 */
export interface Store extends IdempotencyStore, DocumentSearchReader {
  getSession(sessionId: string): Promise<SessionRecord | null>;
  upsertSession(session: SessionRecord): Promise<void>;

  getLeadBySessionId(sessionId: string): Promise<LeadRecord | null>;
  upsertLead(lead: LeadRecord): Promise<void>;
  listLeads(filter?: LeadListFilter): Promise<LeadSummary[]>;

  getEscalation(escalationId: string): Promise<EscalationRecord | null>;
  createEscalation(escalation: EscalationRecord): Promise<void>;
  updateEscalation(
    escalationId: string,
    patch: EscalationPatch,
  ): Promise<EscalationRecord | null>;
  listEscalations(filter?: EscalationListFilter): Promise<EscalationRecord[]>;

  enqueueOutboxEvents(events: OutboxEventRecord[]): Promise<void>;
  getOutboxEvent(eventId: string): Promise<OutboxEventRecord | null>;
  updateOutboxEventDelivery(
    eventId: string,
    update: OutboxEventUpdate,
  ): Promise<OutboxEventRecord | null>;
  listOutboxEvents(filter?: {
    sessionId?: string;
    deliveryStatus?: EventDeliveryStatus;
  }): Promise<OutboxEventRecord[]>;

  appendAuditLog(entry: AuditLogRecord): Promise<void>;
  listAuditLogs(filter?: AuditLogFilter): Promise<AuditLogRecord[]>;

  upsertApprovedDocument(doc: ApprovedSourceDoc, updatedAt?: string): Promise<void>;
  listApprovedDocuments(): Promise<ApprovedDocumentRecord[]>;

  /**
   * Atomically persists session, lead, optional escalation, outbox events,
   * and audit logs for a completed turn.
   */
  commitTurnTransaction(tx: TurnTransactionInput): Promise<void>;
}
